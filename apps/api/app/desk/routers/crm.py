"""Хранилище WorldCashbox CRM: сделки в общей воронке, ИИ — через платформу."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, Conversation, CrmRecord, Lead, Message, Organization, Pipeline, Stage
from app.desk.services.llm import LLMProvider

router = APIRouter(prefix="/desk/crm", tags=["crm"])

CRM_TO_DESK = {
    "new": "Новое обращение",
    "qual": "Консультация",
    "solution": "Интерес",
    "proposal": "Заявка на оборудование",
    "invoice": "Передано менеджеру",
    "deploy": "Передано менеджеру",
    "won": "Успешно",
    "ticket": "Консультация",
    "lost": "Отказ",
}
DESK_TO_CRM = {
    "Новое обращение": "new",
    "Консультация": "qual",
    "Интерес": "solution",
    "Заявка на оборудование": "proposal",
    "Передано менеджеру": "invoice",
    "Успешно": "won",
    "Отказ": "lost",
}
CHANNEL_TO_CRM = {
    "whatsapp": "wa",
    "telegram": "tg",
    "max": "max",
    "call": "call",
    "phone": "call",
    "web": "site",
    "widget": "site",
    "email": "site",
    "site": "site",
}
ROLE_TO_CRM = {
    "user": "client",
    "assistant": "ai",
    "operator": "manager",
    "system": "system",
    "tool": "system",
}


def _ms(dt: datetime | None) -> int:
    if dt is None:
        return int(datetime.now(timezone.utc).timestamp() * 1000)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


async def _pipeline(db: AsyncSession, org_id: str) -> Pipeline:
    pipeline = (
        await db.execute(
            select(Pipeline)
            .where(Pipeline.org_id == org_id, Pipeline.is_default.is_(True))
            .options(selectinload(Pipeline.stages))
        )
    ).scalar_one_or_none()
    if not pipeline:
        pipeline = Pipeline(org_id=org_id, name="Продажи", is_default=True)
        db.add(pipeline)
        await db.flush()
        pipeline.stages = []
    return pipeline


async def _stage_for(db: AsyncSession, pipeline: Pipeline, slug: str) -> Stage:
    name = CRM_TO_DESK.get(slug or "new", "Новое обращение")
    for stage in pipeline.stages:
        if stage.name == name:
            return stage
    stage = Stage(
        pipeline_id=pipeline.id,
        name=name,
        color="#64748b",
        position=len(pipeline.stages),
        is_terminal=name in ("Успешно", "Отказ"),
    )
    db.add(stage)
    await db.flush()
    pipeline.stages.append(stage)
    return stage


def _doc_from_lead(lead: Lead, slug: str) -> dict[str, Any]:
    raw = lead.fields if isinstance(lead.fields, dict) else {}
    doc = dict(raw)
    doc.setdefault("channel", CHANNEL_TO_CRM.get(lead.channel_kind, "site"))
    doc.setdefault("name", lead.contact_name or "")
    doc.setdefault("phone", lead.contact_phone or "")
    doc.setdefault("stage", slug)
    doc.setdefault("messages", [])
    doc.setdefault("tasks", [])
    doc.setdefault("calls", [])
    doc.setdefault("log", [])
    doc.setdefault("createdAt", _ms(lead.created_at))
    doc.setdefault("updatedAt", _ms(lead.updated_at))
    doc.setdefault("autopilot", True)
    doc.setdefault("unread", False)
    doc["stage"] = raw.get("stage") or slug
    return doc


def _apply_doc(lead: Lead, doc: dict[str, Any], stage: Stage | None) -> None:
    messages = doc.get("messages") if isinstance(doc.get("messages"), list) else []
    preview = ""
    for msg in reversed(messages):
        if isinstance(msg, dict) and msg.get("from") != "system" and msg.get("text"):
            preview = str(msg.get("text"))[:500]
            break
    if stage is not None:
        lead.stage_id = stage.id
    lead.contact_name = str(doc.get("name") or lead.contact_name or "")[:255]
    lead.contact_phone = str(doc.get("phone") or "")[:64]
    lead.contact_email = str(doc.get("email") or lead.contact_email or "")[:255]
    lead.channel_kind = str(doc.get("channel") or lead.channel_kind or "site")[:32]
    lead.last_message_preview = preview
    lead.fields = doc
    flag_modified(lead, "fields")
    if doc.get("conversationId"):
        lead.conversation_id = str(doc["conversationId"])[:36]


async def _record(db: AsyncSession, org_id: str, bucket: str, key: str) -> CrmRecord | None:
    return (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id, CrmRecord.bucket == bucket, CrmRecord.key == key
            )
        )
    ).scalar_one_or_none()


async def _put_record(db: AsyncSession, org_id: str, bucket: str, key: str, payload: Any) -> None:
    row = await _record(db, org_id, bucket, key)
    if row:
        row.payload = payload
        flag_modified(row, "payload")
    else:
        db.add(CrmRecord(org_id=org_id, bucket=bucket, key=key, payload=payload))


@router.get("/snapshot")
async def snapshot(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    pipeline = await _pipeline(db, auth.org.id)
    stage_slug = {s.id: DESK_TO_CRM.get(s.name, "new") for s in pipeline.stages}
    leads = (
        await db.execute(select(Lead).where(Lead.org_id == auth.org.id).order_by(Lead.updated_at.desc()))
    ).scalars().all()
    out: dict[str, Any] = {}
    seen_conversations: set[str] = set()
    foreign_ids = {lead.id for lead in leads if lead.pipeline_id != pipeline.id}
    foreign_convs = {
        lead.conversation_id for lead in leads if lead.pipeline_id != pipeline.id and lead.conversation_id
    }
    for lead in leads:
        if lead.pipeline_id != pipeline.id:
            continue
        slug = stage_slug.get(lead.stage_id, "new")
        out[lead.id] = _doc_from_lead(lead, slug)
        if lead.conversation_id:
            seen_conversations.add(lead.conversation_id)
        seen_conversations.add(lead.id)

    convs = (
        await db.execute(
            select(Conversation)
            .where(Conversation.org_id == auth.org.id)
            .options(selectinload(Conversation.messages))
            .order_by(Conversation.updated_at.desc())
        )
    ).scalars().all()
    for conv in convs:
        if conv.id in seen_conversations or conv.id in foreign_convs or (conv.lead_id and conv.lead_id in out):
            continue
        if conv.lead_id and conv.lead_id in foreign_ids:
            continue
        msgs = []
        for m in conv.messages or []:
            if not isinstance(m, Message):
                continue
            msgs.append(
                {
                    "id": m.id,
                    "from": ROLE_TO_CRM.get(m.role.value if hasattr(m.role, "value") else str(m.role), "system"),
                    "text": m.content or "",
                    "ts": _ms(m.created_at),
                }
            )
        out[conv.id] = {
            "channel": CHANNEL_TO_CRM.get(conv.channel_kind, "site"),
            "name": conv.contact_name or "Клиент",
            "phone": conv.contact_phone or "",
            "company": "",
            "stage": "new",
            "createdAt": _ms(conv.created_at),
            "updatedAt": _ms(conv.updated_at),
            "score": 0,
            "aiSummary": "",
            "nextAction": "",
            "autopilot": not conv.agent_paused and not conv.human_takeover,
            "handoff": bool(conv.human_takeover),
            "unread": True,
            "owner": "",
            "messages": msgs,
            "calls": [],
            "tasks": [],
            "log": [],
            "docs": None,
            "lostReason": "",
            "flags": {},
            "draft": "",
            "handle": conv.external_thread_id or "",
            "conversationId": conv.id,
            "clientIdx": -1,
        }

    settings_row = await _record(db, auth.org.id, "settings", "main")
    bulk: dict[str, Any] = {}
    rows = (
        await db.execute(select(CrmRecord).where(CrmRecord.org_id == auth.org.id, CrmRecord.bucket == "bulk"))
    ).scalars().all()
    for row in rows:
        bulk[row.key] = row.payload
    return {
        "leads": out,
        "settings": settings_row.payload if settings_row else None,
        "bulk": bulk,
    }


@router.put("/leads/{lead_id}")
async def save_lead(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    if len(lead_id) > 36:
        raise HTTPException(400, "Слишком длинный id сделки")
    pipeline = await _pipeline(db, auth.org.id)
    stage = await _stage_for(db, pipeline, str(body.get("stage") or "new"))
    lead = await db.get(Lead, lead_id)
    if lead and lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    keep_funnel = bool(lead and lead.pipeline_id and lead.pipeline_id != pipeline.id)
    if not lead:
        lead = Lead(
            id=lead_id,
            org_id=auth.org.id,
            pipeline_id=pipeline.id,
            stage_id=stage.id,
            contact_name="",
            contact_phone="",
            contact_email="",
            channel_kind="site",
            last_message_preview="",
            fields={},
        )
        db.add(lead)
    if not keep_funnel:
        lead.pipeline_id = pipeline.id
    _apply_doc(lead, body, None if keep_funnel else stage)
    await db.commit()
    return {"ok": True}


@router.delete("/leads/{lead_id}")
async def remove_lead(
    lead_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    lead = await db.get(Lead, lead_id)
    if lead and lead.org_id == auth.org.id:
        await db.delete(lead)
        await db.commit()
    return {"ok": True}


@router.put("/settings")
async def save_settings(
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    await _put_record(db, auth.org.id, "settings", "main", body)
    await db.commit()
    return {"ok": True}


@router.put("/bulk/{key}")
async def save_bulk(
    key: str,
    body: Any = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    if key not in ("clients", "catalog", "meta"):
        raise HTTPException(400, "Неизвестный раздел")
    await _put_record(db, auth.org.id, "bulk", key, body)
    await db.commit()
    return {"ok": True}


class ReplaceIn(BaseModel):
    leads: dict[str, Any] = {}
    settings: dict[str, Any] | None = None


@router.post("/replace")
async def replace_all(
    body: ReplaceIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    pipeline = await _pipeline(db, auth.org.id)
    existing = (
        await db.execute(select(Lead).where(Lead.org_id == auth.org.id))
    ).scalars().all()
    keep = set(body.leads)
    for lead in existing:
        if lead.pipeline_id != pipeline.id:
            continue
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        if lead.id not in keep and "stage" in fields and "messages" in fields:
            await db.delete(lead)
    for lead_id, doc in body.leads.items():
        if not isinstance(doc, dict) or len(lead_id) > 36:
            continue
        stage = await _stage_for(db, pipeline, str(doc.get("stage") or "new"))
        lead = await db.get(Lead, lead_id)
        if lead and (lead.org_id != auth.org.id or lead.pipeline_id != pipeline.id):
            continue
        if not lead:
            lead = Lead(
                id=lead_id,
                org_id=auth.org.id,
                pipeline_id=pipeline.id,
                stage_id=stage.id,
                contact_name="",
                contact_phone="",
                contact_email="",
                channel_kind="site",
                last_message_preview="",
                fields={},
            )
            db.add(lead)
            lead.pipeline_id = pipeline.id
        _apply_doc(lead, doc, stage)
    if body.settings is not None:
        await _put_record(db, auth.org.id, "settings", "main", body.settings)
    await db.commit()
    return {"ok": True}


class AiIn(BaseModel):
    prompt: str
    lead_id: str | None = None


_HELLO = re.compile(
    r"^(?:здравствуйте|добрый\s+(?:день|вечер|утро)|приветствую|привет)[!,.]*\s*",
    re.IGNORECASE,
)


async def _client_agent(db: AsyncSession, org_id: str) -> Agent | None:
    rows = (
        await db.execute(
            select(Agent)
            .where(Agent.org_id == org_id, Agent.is_active.is_(True), Agent.audience == "client")
            .order_by(Agent.created_at.asc())
        )
    ).scalars().all()
    for agent in rows:
        if agent.department == "sales":
            return agent
    return rows[0] if rows else None


def _parse_json(text: str) -> dict[str, Any]:
    raw = re.sub(r"```(?:json)?", "", text or "").strip("` \n")
    start = raw.find("{")
    if start < 0:
        raise ValueError("Модель не вернула JSON")
    data, _ = json.JSONDecoder().raw_decode(raw[start:])
    if not isinstance(data, dict):
        raise ValueError("Ожидался объект JSON")
    return data


def _continue_reply(reply: str, prompt: str) -> str:
    """Второе и следующие сообщения не начинаются с приветствия."""
    already = "ИИ-менеджер:" in prompt or "\nАлександр:" in prompt or "Сотрудник:" in prompt
    if not already:
        return reply
    cleaned = _HELLO.sub("", reply or "", count=1).lstrip()
    return cleaned or reply


@router.post("/ai")
async def crm_ai(
    body: AiIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.desk.services.site_catalog import catalog_for, concrete_offer

    org = await db.get(Organization, auth.org.id)
    agent = await _client_agent(db, auth.org.id)
    who = ""
    if agent:
        who = (
            f"Ты — {agent.name}, {agent.role_title} WorldCashbox. "
            f"Для клиента ты сотрудник, не программа.\n"
            f"Цель: {agent.goal}\nТон: {agent.tone}\n{agent.system_prompt}\n"
        )
    catalog = await catalog_for(body.prompt)
    offer = await concrete_offer(body.prompt)
    user = body.prompt[:20000]
    if catalog:
        user += "\n\nКаталог worldcashbox.ru, цены только отсюда:\n" + catalog
    if offer:
        user += "\n\nЭти позиции назови клиенту дословно, с ценами:\n" + offer
    llm = LLMProvider(dict((org.settings or {}).get("llm") or {}) if org else {})
    await db.commit()
    messages = [
        {
            "role": "system",
            "content": (
                who
                + "Веди клиента до покупки. Отвечай на последнее сообщение клиента, не повторяй вопрос, на который он уже ответил. "
                + "Первое своё сообщение начни ровно так: «Здравствуйте! Меня зовут Александр, менеджер компании WorldCashbox.» "
                + "Не пиши «Александр, WorldCashbox». "
                + "Если в переписке уже есть твой ответ, не пиши «Здравствуйте», «Добрый день», «Привет» и не представляйся снова. "
                + "Не называй себя ИИ, ботом, нейросетью или ассистентом. "
                + "Цены бери из блока «Каталог worldcashbox.ru». Не пиши «уточнит менеджер», если позиция есть в каталоге. "
                + "На вопрос о цене или сроке сразу назови модели и цены в тексте ответа. "
                + "Если клиент спрашивает, какие кассы предложить и какие цены или сроки у ФН, перечисли смарт-терминалы и оба срока ФН из блока «Эти позиции назови клиенту». "
                + "Не предлагай фискальный регистратор, если клиент просил кассу. "
                + "В комплект кассы добавь фискальный накопитель, только если он есть в каталоге. "
                + "Когда клиент согласен купить — счёт теми же позициями. Первое слово reply тогда «Счёт». "
                + "Для коммерческого предложения первые слова reply — «Коммерческое предложение». "
                + "Позиции с ценой верни в items. "
                + "Поле stage ставь по смыслу переписки, а не по текущей колонке: "
                + "qual только пока нет состава и цены, proposal когда позиции и сумма уже названы, "
                + "invoice когда клиент согласился или речь о счёте. "
                + "Остальные id: new, solution, deploy, won, ticket, lost. "
                + "Верни только JSON-объект без markdown."
            ),
        },
        {"role": "user", "content": user},
    ]
    try:
        result = await llm.chat(
            messages,
            temperature=0.2,
            max_tokens=1600,
            reasoning_effort="none",
            request_timeout=75.0,
        )
    except Exception as exc:
        if offer:
            return {
                "reply": offer,
                "intent": "sales",
                "stage": "proposal",
                "items": [],
                "agentName": agent.name if agent else "Александр",
                "document": None,
            }
        raise HTTPException(502, "Александр не успел ответить. Отправьте сообщение ещё раз.") from exc
    try:
        data = _parse_json(str(result.get("content") or ""))
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(502, f"Сотрудник не вернул карточку: {exc}") from exc
    if isinstance(data.get("reply"), str):
        data["reply"] = _continue_reply(data["reply"], body.prompt)
    data["agentName"] = agent.name if agent else "Александр"
    data["document"] = await _attach_pdf(db, auth.org.id, body.lead_id, data)
    _raise_stage(data)
    return data


_STAGE_FLOOR = {
    "invoice": {"invoice", "deploy", "won", "lost"},
    "proposal": {"proposal", "invoice", "deploy", "won", "lost"},
}


def _raise_stage(data: dict[str, Any]) -> None:
    doc = data.get("document") if isinstance(data.get("document"), dict) else {}
    floor = _STAGE_FLOOR.get(str(doc.get("kind") or ""))
    if floor and str(data.get("stage") or "") not in floor:
        data["stage"] = doc.get("kind")


def _priced_items(data: dict[str, Any]) -> list[dict[str, Any]]:
    raw = data.get("items")
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        try:
            price = float(str(item.get("price") or 0).replace(" ", "").replace(",", "."))
        except ValueError:
            price = 0
        if price > 0 and str(item.get("name") or "").strip():
            out.append(item)
    return out


async def _attach_pdf(
    db: AsyncSession,
    org_id: str,
    lead_id: str | None,
    data: dict[str, Any],
) -> dict[str, str] | None:
    items = _priced_items(data)
    if not items:
        return None
    reply = str(data.get("reply") or "").lstrip().lower()
    first = reply.split("\n", 1)[0]
    if first.startswith("сч"):
        kind = "invoice"
    elif "коммерческ" in reply[:240]:
        kind = "proposal"
    else:
        return None
    lead = await db.get(Lead, lead_id) if lead_id else None
    if lead and lead.org_id != org_id:
        lead = None
    fields = lead.fields if lead and isinstance(lead.fields, dict) else {}
    buyer = str(fields.get("company") or (lead.contact_name if lead else "") or fields.get("name") or "Покупатель")
    from app.desk.services.invoice_pdf import write_document_pdf

    try:
        doc = write_document_pdf(
            org_id=org_id,
            kind=kind,
            buyer_name=buyer,
            buyer_inn=str(fields.get("inn") or ""),
            buyer_address=str(fields.get("city") or ""),
            items=items,
        )
    except Exception:
        return None
    if kind == "invoice":
        note = f"Счёт на оплату № {doc['number']} от {doc['date']} — во вложении."
    else:
        note = f"Коммерческое предложение № {doc['number']} от {doc['date']} — во вложении."
    body = str(data.get("reply") or "").strip()
    data["reply"] = f"{body}\n\n{note}" if body else note
    return {"url": doc["url"], "name": doc["name"], "kind": kind}


_PDF_NAME = re.compile(r"^(?:schet|kp)-\d{4}\.pdf$")


@router.get("/files/{name}")
async def crm_file(name: str, auth: AuthContext = Depends(get_current_auth)):
    from fastapi.responses import FileResponse

    from app.desk.services.documents import _docs_root

    if not _PDF_NAME.match(name):
        raise HTTPException(404, "Документ не найден")
    path = (_docs_root() / auth.org.id / name).resolve()
    root = (_docs_root() / auth.org.id).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Документ не найден")
    return FileResponse(path, media_type="application/pdf", filename=name, content_disposition_type="inline")