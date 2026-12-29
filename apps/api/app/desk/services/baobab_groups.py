"""Группы Баобаба, привязанные к сделке CRM."""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified

from app.desk.models import CrmRecord, Lead, Organization
from app.desk.services import baobab

log = logging.getLogger(__name__)

BUCKET = "baobab_group"
_CRM_TRANSPORT = {"max": "max", "tg": "telegram", "wa": "whatsapp"}
_TRANSPORT_CRM = {value: key for key, value in _CRM_TRANSPORT.items()}


def _ms(value: Any) -> int:
    if isinstance(value, str) and value:
        try:
            dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return 0
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    return 0


def phones_of(raw: Any) -> list[str]:
    text = str(raw or "")
    found: list[str] = []
    for part in re.split(r"[,;\n/]", text):
        key = baobab.phone_key(part)
        if key and key not in found:
            found.append(key)
    if not found:
        key = baobab.phone_key(text)
        if key:
            found.append(key)
    return found


def client_phones(client: dict[str, Any]) -> list[str]:
    found: list[str] = []
    for key in phones_of(client.get("phone")):
        if key not in found:
            found.append(key)
    contacts = client.get("contacts") if isinstance(client.get("contacts"), list) else []
    for row in contacts:
        if not isinstance(row, dict):
            continue
        for key in phones_of(row.get("phone")):
            if key not in found:
                found.append(key)
    return found


def summary(payload: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(payload, dict) or not str(payload.get("chatId") or "").strip():
        return None
    members = payload.get("members") if isinstance(payload.get("members"), list) else []
    return {
        "chatId": str(payload.get("chatId") or ""),
        "title": str(payload.get("title") or "Группа")[:100],
        "transport": str(payload.get("transport") or ""),
        "channel": _TRANSPORT_CRM.get(str(payload.get("transport") or ""), ""),
        "members": [
            {
                "kind": str(item.get("kind") or ""),
                "name": str(item.get("name") or "")[:120],
                "phone": str(item.get("phone") or "")[:32],
            }
            for item in members
            if isinstance(item, dict)
        ],
        "missing": [str(item)[:120] for item in (payload.get("missing") or []) if str(item).strip()][:20],
    }


async def load_group(db, org_id: str, lead_id: str) -> CrmRecord | None:
    return (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == BUCKET,
                CrmRecord.key == lead_id[:64],
            )
        )
    ).scalar_one_or_none()


async def group_summaries(db, org_id: str) -> dict[str, dict[str, Any]]:
    rows = (
        await db.execute(select(CrmRecord).where(CrmRecord.org_id == org_id, CrmRecord.bucket == BUCKET))
    ).scalars().all()
    out: dict[str, dict[str, Any]] = {}
    for row in rows:
        item = summary(row.payload if isinstance(row.payload, dict) else None)
        if item:
            out[str(row.key)] = item
    return out


async def drop_group(db, org_id: str, lead_id: str) -> None:
    row = await load_group(db, org_id, lead_id)
    if row is not None:
        await db.delete(row)


def _message_view(item: dict[str, Any], base_url: str) -> dict[str, Any] | None:
    if item.get("direction") not in ("in", "out"):
        return None
    message_id = str(item.get("id") or "").strip()
    files = []
    raw_files = item.get("attachments") if isinstance(item.get("attachments"), list) else []
    for row in raw_files[:6]:
        if isinstance(row, dict) and row.get("url"):
            files.append({"kind": str(row.get("kind") or "")[:32], "url": str(row.get("url") or "")[:500]})
    text = str(item.get("text") or "").strip()
    if not text and files:
        text = "Файл"
    if not message_id or not text:
        return None
    author = baobab.outbound_author(item)
    if not author and item.get("direction") == "in":
        author = str(item.get("senderName") or item.get("fromName") or item.get("title") or "").strip()[:80]
    view = {
        "id": message_id[:80],
        "from": "manager" if item.get("direction") == "out" else "client",
        "text": text[:4000],
        "ts": _ms(item.get("createdAt")) or int(datetime.now(timezone.utc).timestamp() * 1000),
        "who": author or ("Менеджер" if item.get("direction") == "out" else "Участник"),
    }
    if files:
        view["files"] = files
    return view


async def refresh_messages(org: Organization, payload: dict[str, Any]) -> list[dict[str, Any]]:
    url, key = baobab.credentials(org)
    chat_id = str(payload.get("chatId") or "").strip()
    if not key or not chat_id:
        stored = payload.get("messages") if isinstance(payload.get("messages"), list) else []
        return [row for row in stored if isinstance(row, dict)]
    remote = await baobab.list_messages(url, key, chat_id)
    messages = []
    for item in remote:
        view = _message_view(item, url)
        if view:
            messages.append(view)
    messages.sort(key=lambda row: row.get("ts") or 0)
    return messages[-200:]


async def _resolve_member(url: str, key: str, channel_id: str, phone: str, name: str) -> dict[str, str]:
    queries = []
    number = baobab.phone_key(phone)
    if number:
        queries.extend(["+" + number, number])
    if name and len(name.strip()) >= 2:
        queries.append(name.strip()[:100])
    last_error = ""
    for query in queries:
        try:
            found = await baobab.search_group_members(url, key, channel_id, query, remote=True)
        except baobab.BaobabError as exc:
            last_error = exc.detail
            continue
        picked = baobab.pick_group_member(found, number or phone)
        if picked:
            return picked
    if last_error:
        raise baobab.BaobabError(404, f"{name}: {last_error}" if name else last_error)
    raise baobab.BaobabError(404, f"В мессенджере нет номера {name or phone}".strip())


def _pick_channel(channels: list[dict[str, Any]], transport: str) -> dict[str, Any]:
    chosen = None
    for item in channels:
        if not baobab.channel_can_group(item):
            continue
        if transport and str(item.get("transport") or "") != transport:
            continue
        chosen = item
        if item.get("status") == "connected":
            break
    if chosen is None and not transport:
        for item in channels:
            if baobab.channel_can_group(item):
                return item
    if chosen is None:
        raise baobab.BaobabError(
            404,
            "Нет канала, где можно создать группу. В Баобабе у аккаунта должно быть право создавать группы",
        )
    return chosen


async def create_for_lead(
    db,
    org: Organization,
    lead: Lead,
    *,
    title: str,
    channel: str,
    people: list[dict[str, str]],
) -> dict[str, Any]:
    """people: {kind, name, phone}. Номера уже сверены с «Людьми» и базой клиентов."""
    existing = await load_group(db, org.id, lead.id)
    if existing and isinstance(existing.payload, dict) and existing.payload.get("chatId"):
        raise baobab.BaobabError(409, "У этой сделки уже есть группа")
    url, key = baobab.credentials(org)
    if not key:
        raise baobab.BaobabError(400, "Мессенджер не подключён")
    transport = _CRM_TRANSPORT.get(channel, channel if channel in _TRANSPORT_CRM else "")
    channels = await baobab.list_channels(url, key)
    picked = _pick_channel(channels, transport)
    channel_id = str(picked.get("id") or "")
    transport = str(picked.get("transport") or transport)
    resolved: list[dict[str, str]] = []
    stored_people: list[dict[str, str]] = []
    seen: set[str] = set()
    for person in people:
        phone = baobab.phone_key(person.get("phone") or "")
        name = str(person.get("name") or "").strip()[:120]
        if not phone:
            raise baobab.BaobabError(400, f"У «{name or 'участника'}» нет телефона")
        if phone in seen:
            continue
        seen.add(phone)
        member = await _resolve_member(url, key, channel_id, phone, name)
        if member["peer"] in {item["peer"] for item in resolved}:
            continue
        resolved.append(member)
        stored_people.append({"kind": str(person.get("kind") or ""), "name": name, "phone": phone})
    if not resolved:
        raise baobab.BaobabError(400, "Выберите сотрудников или клиентов с телефоном")
    if len(resolved) > 50:
        raise baobab.BaobabError(400, "В группе может быть не больше 50 участников")
    request_id = str(uuid4())
    created = await baobab.create_group(
        url,
        key,
        channel_id,
        title=title,
        request_id=request_id,
        members=resolved,
    )
    chat_id = baobab.chat_id_from(created)
    if not chat_id:
        raise baobab.BaobabError(502, "Баобаб не вернул группу")
    missing_raw = created.get("missing") if isinstance(created.get("missing"), list) else []
    missing = []
    for index in missing_raw:
        if isinstance(index, int) and 0 <= index < len(stored_people):
            missing.append(stored_people[index]["name"] or stored_people[index]["phone"])
    payload = {
        "chatId": chat_id,
        "title": title[:100],
        "transport": transport,
        "channelId": channel_id,
        "requestId": request_id,
        "members": stored_people,
        "missing": missing,
        "messages": [],
    }
    try:
        payload["messages"] = await refresh_messages(org, payload)
    except baobab.BaobabError:
        log.exception("baobab group history")
    row = existing or CrmRecord(org_id=org.id, bucket=BUCKET, key=lead.id[:64], payload={})
    row.payload = payload
    flag_modified(row, "payload")
    if existing is None:
        db.add(row)
    await db.commit()
    return payload


async def send_group_message(db, org: Organization, lead_id: str, text: str, who: str) -> dict[str, Any]:
    row = await load_group(db, org.id, lead_id)
    payload = dict(row.payload) if row and isinstance(row.payload, dict) else {}
    chat_id = str(payload.get("chatId") or "").strip()
    if not chat_id:
        raise baobab.BaobabError(404, "Группа ещё не создана")
    body = str(text or "").strip()
    if not body or len(body) > 4096:
        raise baobab.BaobabError(400, "Напишите сообщение до 4096 символов")
    url, key = baobab.credentials(org)
    if not key:
        raise baobab.BaobabError(400, "Мессенджер не подключён")
    request_id = str(uuid4())
    await baobab.send_message(url, key, chat_id, body, request_id)
    try:
        payload["messages"] = await refresh_messages(org, payload)
    except baobab.BaobabError:
        messages = payload.get("messages") if isinstance(payload.get("messages"), list) else []
        messages.append(
            {
                "id": request_id,
                "from": "manager",
                "text": body,
                "ts": int(datetime.now(timezone.utc).timestamp() * 1000),
                "who": who or "Менеджер",
                "sent": True,
            }
        )
        payload["messages"] = messages[-200:]
    row.payload = payload
    flag_modified(row, "payload")
    await db.commit()
    return payload


async def read_group(db, org: Organization, lead_id: str) -> dict[str, Any] | None:
    row = await load_group(db, org.id, lead_id)
    if row is None or not isinstance(row.payload, dict) or not row.payload.get("chatId"):
        return None
    payload = dict(row.payload)
    try:
        payload["messages"] = await refresh_messages(org, payload)
        row.payload = payload
        flag_modified(row, "payload")
        await db.commit()
    except baobab.BaobabError:
        log.exception("baobab group refresh")
    return payload


async def import_group_messages(db, org: Organization) -> int:
    """Подтянуть новые сообщения уже созданных групп. Личные диалоги сюда не попадают."""
    rows = (
        await db.execute(select(CrmRecord).where(CrmRecord.org_id == org.id, CrmRecord.bucket == BUCKET))
    ).scalars().all()
    updated = 0
    for row in rows[:40]:
        payload = dict(row.payload) if isinstance(row.payload, dict) else {}
        if not payload.get("chatId"):
            continue
        try:
            messages = await refresh_messages(org, payload)
        except baobab.BaobabError:
            log.exception("baobab group sync")
            continue
        if messages != payload.get("messages"):
            payload["messages"] = messages
            row.payload = payload
            flag_modified(row, "payload")
            updated += 1
    if updated:
        await db.commit()
    return updated
