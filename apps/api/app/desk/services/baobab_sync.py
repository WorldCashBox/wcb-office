"""Подтянуть каналы и новые диалоги Baobab в CRM."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified

from app.desk.models import Channel, ChannelKind, Conversation, CrmRecord, Organization
from app.desk.services import baobab
from app.desk.services.agent_runtime import ingest_user_message

log = logging.getLogger(__name__)

_KIND = {
    "telegram": ChannelKind.telegram,
    "whatsapp": ChannelKind.whatsapp,
    "max": ChannelKind.max,
}


def _parse_dt(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _message_text(item: dict[str, Any]) -> str:
    text = str(item.get("text") or "").strip()
    if text:
        return text
    attachments = item.get("attachments") if isinstance(item.get("attachments"), list) else []
    kinds = [str(a.get("kind") or "файл") for a in attachments if isinstance(a, dict)]
    if kinds:
        return "Вложение: " + ", ".join(kinds)
    return ""


async def _seen(db, org_id: str, message_id: str) -> bool:
    row = (
        await db.execute(
            select(CrmRecord.id).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "baobab_msg",
                CrmRecord.key == message_id[:64],
            )
        )
    ).first()
    return row is not None


async def _mark(db, org_id: str, message_id: str, chat_id: str) -> None:
    db.add(
        CrmRecord(
            org_id=org_id,
            bucket="baobab_msg",
            key=message_id[:64],
            payload={"chatId": chat_id},
        )
    )


async def upsert_channels(db, org: Organization, remote: list[dict[str, Any]]) -> dict[str, Channel]:
    linked: dict[str, Channel] = {}
    existing = (
        await db.execute(select(Channel).where(Channel.org_id == org.id))
    ).scalars().all()
    by_remote = {
        str((ch.config or {}).get("baobab_channel_id")): ch
        for ch in existing
        if (ch.config or {}).get("baobab_channel_id")
    }
    for item in remote:
        remote_id = str(item.get("id") or "")
        transport = str(item.get("transport") or "")
        kind = _KIND.get(transport)
        if not remote_id or kind is None:
            continue
        ch = by_remote.get(remote_id)
        if ch is None:
            ch = Channel(
                org_id=org.id,
                kind=kind,
                name=str(item.get("label") or transport)[:120],
                is_active=item.get("status") == "connected",
                config={
                    "source": "baobab",
                    "baobab_channel_id": remote_id,
                    "transport": transport,
                    "status": str(item.get("status") or ""),
                },
            )
            db.add(ch)
        else:
            ch.name = str(item.get("label") or ch.name)[:120]
            ch.is_active = item.get("status") == "connected"
            cfg = dict(ch.config or {})
            cfg.update(
                {
                    "source": "baobab",
                    "baobab_channel_id": remote_id,
                    "transport": transport,
                    "status": str(item.get("status") or ""),
                }
            )
            ch.config = cfg
            flag_modified(ch, "config")
        linked[remote_id] = ch
    await db.flush()
    return linked


async def import_new_messages(db, org: Organization, url: str, key: str, channels: dict[str, Channel]) -> int:
    settings = dict(org.settings or {})
    stored = dict(settings.get("baobab") or {})
    cursor = _parse_dt(stored.get("cursor")) or (datetime.now(timezone.utc) - timedelta(hours=24))
    chats = await baobab.list_chats(url, key)
    dialogs = []
    for chat in chats:
        if chat.get("kind") != "dialog":
            continue
        seen_at = _parse_dt(chat.get("lastMessageAt"))
        if seen_at is None or seen_at < cursor:
            continue
        if str(chat.get("channelId") or "") not in channels:
            continue
        dialogs.append(chat)
    dialogs.sort(key=lambda row: str(row.get("lastMessageAt") or ""))
    imported = 0
    newest = cursor
    for chat in dialogs[:40]:
        chat_id = str(chat.get("id") or "")
        channel = channels.get(str(chat.get("channelId") or ""))
        if not chat_id or channel is None:
            continue
        try:
            messages = await baobab.list_messages(url, key, chat_id)
        except baobab.BaobabError:
            log.warning("baobab messages failed chat")
            continue
        fresh = []
        for item in messages:
            if item.get("direction") != "in":
                continue
            created = _parse_dt(item.get("createdAt"))
            if created is None or created < cursor:
                continue
            fresh.append(item)
        for item in fresh[-15:]:
            message_id = str(item.get("id") or "")
            text = _message_text(item)
            if not message_id or not text or await _seen(db, org.id, message_id):
                continue
            thread = f"bb:{chat_id}"
            conv = (
                await db.execute(
                    select(Conversation).where(
                        Conversation.org_id == org.id,
                        Conversation.external_thread_id == thread,
                    )
                )
            ).scalar_one_or_none()
            if conv is None:
                conv = Conversation(
                    org_id=org.id,
                    channel_id=channel.id,
                    agent_id=channel.agent_id,
                    channel_kind=str(chat.get("transport") or channel.kind.value),
                    contact_name=str(chat.get("title") or "Клиент")[:255],
                    external_thread_id=thread,
                )
                db.add(conv)
                await db.commit()
                await db.refresh(conv)
            await ingest_user_message(
                db,
                conversation=conv,
                content=text,
                meta={"baobabMessageId": message_id, "chatId": chat_id},
                run_agent=True,
                wait_for_agent=False,
                deliver_outbound=True,
            )
            await _mark(db, org.id, message_id, chat_id)
            await db.commit()
            imported += 1
            created = _parse_dt(item.get("createdAt"))
            if created and created > newest:
                newest = created
    stored["cursor"] = newest.isoformat()
    settings["baobab"] = {**stored, "url": url}
    if "api_key" not in stored and key:
        # Ключ из окружения не копируем в базу.
        pass
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    return imported


async def sync_org(db, org: Organization) -> dict[str, Any]:
    url, key = baobab.credentials(org)
    if not key:
        return {"configured": False, "channels": [], "linked": 0, "imported": 0}
    remote = await baobab.list_channels(url, key)
    linked = await upsert_channels(db, org, remote)
    await db.commit()
    imported = await import_new_messages(db, org, url, key, linked)
    public = [
        {
            "id": str(item.get("id") or ""),
            "transport": str(item.get("transport") or ""),
            "label": str(item.get("label") or ""),
            "status": str(item.get("status") or ""),
            "linked": str(item.get("id") or "") in linked,
        }
        for item in remote
    ]
    return {"configured": True, "channels": public, "linked": len(linked), "imported": imported}


async def relay_crm_reply(db, org: Organization, doc: dict[str, Any]) -> None:
    handle = str(doc.get("handle") or "")
    if not handle.startswith("bb:"):
        return
    messages = doc.get("messages") if isinstance(doc.get("messages"), list) else []
    last = None
    for item in reversed(messages):
        if isinstance(item, dict) and item.get("from") == "manager" and str(item.get("text") or "").strip():
            last = item
            break
    if not last:
        return
    message_id = str(last.get("id") or "")
    if not message_id or await _seen(db, org.id, "out:" + message_id):
        return
    url, key = baobab.credentials(org)
    if not key:
        return
    try:
        await baobab.send_message(url, key, handle[3:], str(last.get("text")).strip())
    except baobab.BaobabError:
        log.warning("baobab outbound failed")
        return
    await _mark(db, org.id, "out:" + message_id, handle[3:])
    await db.commit()


async def run_forever() -> None:
    from app.desk.db import SessionLocal

    while True:
        try:
            async with SessionLocal() as db:
                orgs = (await db.execute(select(Organization))).scalars().all()
                for org in orgs:
                    url, key = baobab.credentials(org)
                    if not key:
                        continue
                    try:
                        await sync_org(db, org)
                    except Exception:
                        log.exception("baobab sync failed")
                        await db.rollback()
        except Exception:
            log.exception("baobab loop failed")
        await asyncio.sleep(20)
