"""Исходящие клиенту из инженерной задачи — только по явной кнопке инженера."""

from __future__ import annotations

import logging
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import Conversation, CrmClient, Lead
from app.desk.services.outbound import deliver_to_channel
from app.models import Client, ClientContact, ClientContactChannel, EngineeringJob
from app.services.engineering_saby import desk_org_id_for_slug

log = logging.getLogger("office.engineering.outbound")

KIND_LABEL = {
    "diagnostics": "Диагностика",
    "repair": "Ремонт",
    "registration": "Регистрация",
    "reregistration": "Перерегистрация",
}

CHANNEL_LABEL = {
    "baobab": "MAX",
    "max": "MAX",
    "telegram": "Telegram",
    "whatsapp": "WhatsApp",
    "email": "Email",
    "web": "Веб",
}


def _norm_inn(raw: str) -> str:
    return re.sub(r"\D", "", raw or "")


def _digits_phone(raw: str) -> str:
    return re.sub(r"\D", "", raw or "")


def _channel_label(conv: Conversation) -> str:
    thread = str(conv.external_thread_id or "")
    kind = (conv.channel_kind or "").lower()
    if thread.startswith("bb:") or kind in {"baobab", "max"}:
        return "MAX"
    if thread.startswith("tg:") or kind == "telegram":
        return "Telegram"
    if thread.startswith("wa:") or kind == "whatsapp":
        return "WhatsApp"
    if kind == "email":
        return "Email"
    return CHANNEL_LABEL.get(kind) or (kind or "Чат")


async def _match_hints(db: AsyncSession, job: EngineeringJob) -> tuple[str | None, list[str], list[str]]:
    desk_org_id = await desk_org_id_for_slug(db, job.org_id)
    inns: list[str] = []
    phones: list[str] = []
    inn = _norm_inn(job.saby_inn)
    if inn:
        inns.append(inn)

    if job.client_id:
        office_client = await db.get(Client, job.client_id)
        if office_client and office_client.org_id == job.org_id:
            if office_client.inn:
                inns.append(_norm_inn(office_client.inn))
            contacts = (
                await db.execute(
                    select(ClientContact).where(
                        ClientContact.client_id == office_client.id,
                        ClientContact.deleted_at.is_(None),
                    )
                )
            ).scalars().all()
            contact_ids = [c.id for c in contacts]
            if contact_ids:
                channels = (
                    await db.execute(
                        select(ClientContactChannel).where(
                            ClientContactChannel.contact_id.in_(contact_ids),
                            ClientContactChannel.kind.in_(("phone", "whatsapp", "max", "telegram")),
                        )
                    )
                ).scalars().all()
                for channel in channels:
                    phone = _digits_phone(channel.value or "")
                    if phone:
                        phones.append(phone)
        if desk_org_id:
            crm = await db.get(CrmClient, job.client_id)
            if crm and crm.org_id == desk_org_id and isinstance(crm.fields, dict):
                fields = crm.fields
                if fields.get("inn"):
                    inns.append(_norm_inn(str(fields.get("inn"))))
                for key in ("phone", "телефон", "mobile", "тел"):
                    if fields.get(key):
                        phones.append(_digits_phone(str(fields.get(key))))

    inns = list(dict.fromkeys(i for i in inns if i))
    phones = list(dict.fromkeys(p for p in phones if len(p) >= 10))
    return desk_org_id, inns, phones


async def list_client_channels(db: AsyncSession, job: EngineeringJob) -> list[dict[str, str]]:
    """Каналы клиента, куда инженер может вручную отправить запрос."""
    desk_org_id, inns, phones = await _match_hints(db, job)
    if not desk_org_id:
        return []

    scored: list[tuple[int, Conversation]] = []
    leads = (await db.execute(select(Lead).where(Lead.org_id == desk_org_id))).scalars().all()
    for lead in leads:
        if not lead.conversation_id:
            continue
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        lead_inn = _norm_inn(str(fields.get("inn") or fields.get("ИНН") or ""))
        lead_phone = _digits_phone(lead.contact_phone or str(fields.get("phone") or ""))
        score = 0
        if lead_inn and lead_inn in inns:
            score += 3
        if lead_phone and any(lead_phone.endswith(p[-10:]) or p.endswith(lead_phone[-10:]) for p in phones):
            score += 2
        if score <= 0 and not (inns or phones):
            continue
        if score <= 0:
            continue
        conv = await db.get(Conversation, lead.conversation_id)
        if not conv or conv.org_id != desk_org_id:
            continue
        thread = str(conv.external_thread_id or "").strip()
        if not thread:
            continue
        if thread.startswith("bb:"):
            score += 2
        scored.append((score, conv))

    if phones:
        convs = (await db.execute(select(Conversation).where(Conversation.org_id == desk_org_id))).scalars().all()
        seen = {c.id for _, c in scored}
        for conv in convs:
            if conv.id in seen:
                continue
            thread = str(conv.external_thread_id or "").strip()
            if not thread:
                continue
            phone = _digits_phone(conv.contact_phone or "")
            if phone and any(phone.endswith(p[-10:]) or p.endswith(phone[-10:]) for p in phones):
                score = 3 if thread.startswith("bb:") else 1
                scored.append((score, conv))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    out: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    for _, conv in scored:
        if conv.id in seen_ids:
            continue
        seen_ids.add(conv.id)
        out.append(
            {
                "conversationId": conv.id,
                "label": _channel_label(conv),
                "kind": (conv.channel_kind or "").lower() or "chat",
                "preview": (conv.contact_name or conv.contact_phone or conv.external_thread_id or "")[:80],
            }
        )
    return out[:8]


async def resolve_client_conversation(db: AsyncSession, job: EngineeringJob) -> Conversation | None:
    channels = await list_client_channels(db, job)
    if not channels:
        return None
    return await db.get(Conversation, channels[0]["conversationId"])


def _set_delivery(job: EngineeringJob, note: str) -> None:
    job.delivery_note = note[:300]


async def _send(
    db: AsyncSession,
    job: EngineeringJob,
    text: str,
    *,
    label: str,
    conversation_id: str | None = None,
) -> dict[str, Any]:
    text = (text or "").strip()
    if not text:
        _set_delivery(job, f"{label}: пустой текст")
        return {"ok": False, "reason": "empty"}
    try:
        conv: Conversation | None = None
        if conversation_id:
            conv = await db.get(Conversation, conversation_id)
            desk_org_id = await desk_org_id_for_slug(db, job.org_id)
            if conv is None or not desk_org_id or conv.org_id != desk_org_id:
                _set_delivery(job, f"{label}: канал не найден")
                return {"ok": False, "reason": "bad_channel"}
        else:
            conv = await resolve_client_conversation(db, job)
        if conv is None:
            _set_delivery(job, f"{label}: нет чата клиента")
            return {"ok": False, "reason": "no_channel"}
        result = await deliver_to_channel(db, conv, text)
        channel = _channel_label(conv)
        if result.get("ok"):
            _set_delivery(job, f"{label}: отправлено ({channel})")
            result = {**result, "channel": channel, "conversationId": conv.id}
        else:
            reason = str(result.get("reason") or "ошибка")
            _set_delivery(job, f"{label}: не доставлено ({channel}: {reason})")
        return result
    except Exception as exc:  # noqa: BLE001
        log.warning("engineering outbound failed job=%s: %s", job.id, exc)
        _set_delivery(job, f"{label}: ошибка доставки")
        return {"ok": False, "reason": "exception"}


async def notify_checklist(
    db: AsyncSession,
    job: EngineeringJob,
    *,
    conversation_id: str | None = None,
) -> dict[str, Any]:
    from app.services.engineering_desk import checklist_texts

    items = checklist_texts(job.checklist)
    if not items:
        _set_delivery(job, "чеклист: нечего отправлять")
        return {"ok": False, "reason": "no_checklist"}
    body = "Нужны данные для работ:\n" + "\n".join(f"• {item}" for item in items[:20])
    return await _send(db, job, body, label="чеклист", conversation_id=conversation_id)


async def notify_done(
    db: AsyncSession,
    job: EngineeringJob,
    *,
    conversation_id: str | None = None,
) -> dict[str, Any]:
    kind = KIND_LABEL.get(job.kind, job.kind)
    parts = [f"Работы завершены ({kind})."]
    if job.completion_comment:
        parts.append(job.completion_comment.strip()[:500])
    if job.recommendations:
        parts.append("Рекомендации: " + job.recommendations.strip()[:700])
    return await _send(db, job, "\n\n".join(parts), label="готово", conversation_id=conversation_id)
