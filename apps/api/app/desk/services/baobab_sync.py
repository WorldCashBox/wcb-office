"""Подтянуть каналы и новые диалоги Baobab в CRM."""

from __future__ import annotations

import asyncio
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urljoin, urlparse

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.attributes import flag_modified

from app.desk.models import Channel, ChannelKind, Conversation, CrmRecord, Message, MessageRole, Organization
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


def _files(item: dict[str, Any], base_url: str) -> list[dict[str, str]]:
    raw = item.get("attachments") if isinstance(item.get("attachments"), list) else []
    host = urlparse(base_url).hostname or "baobab.worldcashbox.ru"
    allowed = {host, "baobab.worldcashbox.ru"}
    out: list[dict[str, str]] = []
    for row in raw:
        if not isinstance(row, dict) or len(out) >= 6:
            continue
        url = str(row.get("url") or "").strip()
        if url.startswith("/"):
            url = urljoin(base_url, url)
        parsed = urlparse(url)
        if parsed.scheme != "https" or not (parsed.hostname in allowed or str(parsed.hostname or "").endswith(".worldcashbox.ru")):
            continue
        out.append({
            "kind": str(row.get("kind") or "")[:32],
            "mime": str(row.get("mime") or "")[:80],
            "url": url[:500],
        })
    return out


def _label(files: list[dict[str, str]]) -> str:
    kinds = {row.get("kind", "") for row in files}
    mimes = " ".join(row.get("mime", "") for row in files)
    if kinds & {"photo", "image"} or mimes.startswith("image/") or "image/" in mimes:
        return "Фото"
    if kinds & {"voice", "audio"} or "audio/" in mimes:
        return "Голосовое"
    return "Файл" if files else ""


def _message_text(item: dict[str, Any], files: list[dict[str, str]]) -> str:
    text = str(item.get("text") or "").strip()
    if text:
        return text
    return _label(files)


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


async def _fill_who(db, conversation_id: str, message_id: str, who: str) -> None:
    name = str(who or "").strip()
    if not name:
        return
    rows = (await db.execute(select(Message).where(Message.conversation_id == conversation_id))).scalars().all()
    for row in rows:
        meta = row.meta if isinstance(row.meta, dict) else {}
        if str(meta.get("baobabMessageId") or "") != message_id or str(meta.get("who") or "").strip():
            continue
        updated = dict(meta)
        updated["who"] = name[:80]
        row.meta = updated
        flag_modified(row, "meta")
        await db.commit()
        return


async def _fill_files(db, conversation_id: str, message_id: str, files: list[dict[str, str]]) -> None:
    if not files:
        return
    rows = (await db.execute(select(Message).where(Message.conversation_id == conversation_id))).scalars().all()
    for row in rows:
        meta = row.meta if isinstance(row.meta, dict) else {}
        if str(meta.get("baobabMessageId") or "") != message_id:
            continue
        old = meta.get("files") if isinstance(meta.get("files"), list) else []
        if old == files:
            return
        updated = dict(meta)
        updated["files"] = files
        row.meta = updated
        flag_modified(row, "meta")
        if str(row.content or "").startswith("Вложение:") or str(row.content or "") in {"Фото", "Файл", "Голосовое"}:
            row.content = _label(files)
        await db.commit()
        return


async def _mark(db, org_id: str, message_id: str, chat_id: str) -> None:
    db.add(
        CrmRecord(
            org_id=org_id,
            bucket="baobab_msg",
            key=message_id[:64],
            payload={"chatId": chat_id},
        )
    )


async def _claim_outbound(db, org_id: str, message_id: str, chat_id: str) -> bool:
    """Занять сообщение до отправки. Повтор того же id ничего не шлёт."""
    key = ("out:" + message_id)[:64]
    if await _seen(db, org_id, key):
        return False
    await _mark(db, org_id, key, chat_id)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return False
    return True


async def _release_outbound(db, org_id: str, message_id: str) -> None:
    key = ("out:" + message_id)[:64]
    row = (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "baobab_msg",
                CrmRecord.key == key,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        return
    await db.delete(row)
    await db.commit()


def manager_echo(existing: list[Any], item: dict[str, Any]) -> bool:
    """Копия уже показанной реплики менеджера, которую Баобаб вернул обратно."""
    if item.get("from") != "manager":
        return False
    text = str(item.get("text") or "").strip()
    if not text:
        return False
    try:
        ts = int(item.get("ts") or 0)
    except (TypeError, ValueError):
        ts = 0
    for old in existing:
        if not isinstance(old, dict) or str(old.get("id") or "") == str(item.get("id") or ""):
            continue
        if old.get("from") not in {"manager", "ai"}:
            continue
        if str(old.get("text") or "").strip() != text:
            continue
        try:
            old_ts = int(old.get("ts") or 0)
        except (TypeError, ValueError):
            old_ts = 0
        if not ts or not old_ts or abs(ts - old_ts) <= 3 * 60 * 1000:
            return True
    return False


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
    now = datetime.now(timezone.utc)
    cursor = _parse_dt(stored.get("cursor")) or (now - timedelta(hours=24))
    backfill = stored.get("mediaFix") != "4"
    floor = now - timedelta(days=7) if backfill else cursor
    chats = await baobab.list_chats(url, key)
    dialogs = []
    for chat in chats:
        if chat.get("kind") != "dialog":
            continue
        seen_at = _parse_dt(chat.get("lastMessageAt"))
        if seen_at is None or seen_at < floor:
            continue
        if str(chat.get("channelId") or "") not in channels:
            continue
        dialogs.append(chat)
    dialogs.sort(key=lambda row: str(row.get("lastMessageAt") or ""))
    imported = 0
    newest = cursor
    for chat in dialogs[-40:]:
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
            if item.get("direction") not in ("in", "out"):
                continue
            created = _parse_dt(item.get("createdAt"))
            if created is None or (not backfill and created < cursor):
                continue
            fresh.append(item)
        for item in fresh[-30:]:
            message_id = str(item.get("id") or "")
            files = _files(item, url)
            text = _message_text(item, files)
            created = _parse_dt(item.get("createdAt"))
            if not message_id or not text:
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
            if await _seen(db, org.id, message_id):
                await _fill_files(db, conv.id, message_id, files)
                if item.get("direction") == "out":
                    await _fill_who(db, conv.id, message_id, baobab.outbound_author(item))
                continue
            meta = {"baobabMessageId": message_id, "chatId": chat_id, "files": files}
            author = baobab.outbound_author(item) if item.get("direction") == "out" else ""
            if author:
                meta["who"] = author
            if item.get("direction") == "out":
                if await _seen(db, org.id, _out_fingerprint(chat_id, text)):
                    await _mark(db, org.id, message_id, chat_id)
                    await db.commit()
                    continue
                db.add(
                    Message(
                        org_id=org.id,
                        conversation_id=conv.id,
                        role=MessageRole.operator,
                        content=text,
                        meta=meta,
                        created_at=created or datetime.now(timezone.utc),
                    )
                )
                # Чтобы CRM не переотправляла эхо обратно в MAX при save сделки.
                await _mark(db, org.id, _out_fingerprint(chat_id, text), chat_id)
                await db.commit()
                if not backfill and len(text.strip()) >= 8:
                    try:
                        from app.desk.services.manager_study import mark_manager_study_dirty

                        await mark_manager_study_dirty(db, org)
                    except Exception:
                        log.exception("manager study dirty after baobab out")
            else:
                await ingest_user_message(
                    db,
                    conversation=conv,
                    content=text,
                    meta=meta,
                    run_agent=not backfill,
                    wait_for_agent=False,
                    deliver_outbound=not backfill,
                )
            await _mark(db, org.id, message_id, chat_id)
            await db.commit()
            imported += 1
            if created and created > newest:
                newest = created
    stored["cursor"] = newest.isoformat()
    stored["mediaAt"] = datetime.now(timezone.utc).isoformat()
    stored["mediaFix"] = "4"
    # Берём актуальные settings (могли обновиться dirty-флагом обучения).
    final_settings = dict(org.settings or {})
    final_settings["baobab"] = {**stored, "url": url}
    if "api_key" not in stored and key:
        # Ключ из окружения не копируем в базу.
        pass
    org.settings = final_settings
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


_RELAY_STUBS = frozenset({"Файл", "Фото", "Голосовое", "Документ", "Вложение"})


def _out_fingerprint(chat_id: str, text: str) -> str:
    raw = f"{chat_id}\n{text.strip()}".encode("utf-8")
    return "outtext:" + hashlib.sha1(raw).hexdigest()[:40]


def _offer_upload(org_id: str, file_url: str, display_name: str) -> tuple[bytes, str]:
    """Байты нашего PDF. Без файла подпись в мессенджер не уходит."""
    stored = baobab.offer_pdf_name(file_url)
    if not stored:
        raise baobab.BaobabError(400, "К сообщению приложен не счёт")
    from app.desk.services.documents import _docs_root

    folder = (_docs_root() / str(org_id)).resolve()
    path = (folder / stored).resolve()
    if folder not in path.parents or not path.is_file():
        raise baobab.BaobabError(404, "PDF не найден — в мессенджер ушёл бы только текст")
    data = path.read_bytes()
    if not data.startswith(b"%PDF"):
        raise baobab.BaobabError(400, "Файл счёта повреждён")
    shown = str(display_name or "").replace("\\", "/").split("/")[-1].strip()
    if not shown.lower().endswith(".pdf"):
        shown = stored
    return data, shown[:180]


def _relayable_manager_text(item: dict[str, Any]) -> str:
    """Текст, который реально набрали в CRM — не ярлык вложения и не эхо из Baobab."""
    text = str(item.get("text") or "").strip()
    if not text or text in _RELAY_STUBS or text.startswith("Вложение:"):
        return ""
    # Уже пришло из канала (вложение / baobab id) — обратно в MAX не шлём.
    files = item.get("files")
    if isinstance(files, list) and files:
        return ""
    meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}
    if meta.get("baobabMessageId") or meta.get("chatId"):
        return ""
    return text


_CRM_TRANSPORT = {"max": "max", "tg": "telegram", "wa": "whatsapp"}


async def relay_crm_reply(db, org: Organization, doc: dict[str, Any], message_id: str = "") -> str:
    """Отправка одного сообщения, которое менеджер только что отметил кнопкой «Отправить»."""
    message_id = str(message_id or "").strip()
    if not message_id:
        return ""
    messages = doc.get("messages") if isinstance(doc.get("messages"), list) else []
    last = None
    for item in messages:
        if isinstance(item, dict) and str(item.get("id") or "") == message_id:
            last = item
            break
    # Только явная кнопка «Отправить»: deliver строго true и автор — менеджер.
    # Сообщения ИИ, эхо из Баобаба и повторное сохранение сделки сюда не попадают.
    if not last or last.get("from") != "manager" or last.get("deliver") is not True:
        return ""
    text = _relayable_manager_text(last)
    if not text:
        return ""
    via = str(doc.get("replyVia") or doc.get("channel") or "")
    transport = _CRM_TRANSPORT.get(via)
    if not transport:
        raise baobab.BaobabError(400, "Выберите MAX, Telegram или WhatsApp")
    book = dict(doc.get("replyHandles") or {}) if isinstance(doc.get("replyHandles"), dict) else {}
    handle = str(book.get(via) or "")
    legacy = str(doc.get("handle") or "")
    legacy_via = str(doc.get("handleVia") or "")
    if not handle.startswith("bb:") and legacy.startswith("bb:") and (not legacy_via or legacy_via == via):
        handle = legacy
    if not handle.startswith("bb:"):
        url, key = baobab.credentials(org)
        if not key:
            raise baobab.BaobabError(400, "Мессенджер не подключён")
        chat_id = await baobab.open_dialog(
            url,
            key,
            transport=transport,
            phone=str(doc.get("phone") or ""),
            title=str(doc.get("name") or ""),
            company=str(doc.get("company") or ""),
        )
        handle = "bb:" + chat_id
    book[via] = handle
    doc["replyHandles"] = book
    doc["replyVia"] = via
    doc["handle"] = handle
    doc["handleVia"] = via
    chat_id = handle[3:]
    message_id = str(last.get("id") or "")
    if not message_id:
        return handle
    if not await _claim_outbound(db, org.id, message_id, chat_id):
        last["deliver"] = False
        last["sent"] = True
        return handle
    url, key = baobab.credentials(org)
    if not key:
        await _release_outbound(db, org.id, message_id)
        raise baobab.BaobabError(400, "Мессенджер не подключён")
    file_url = str(last.get("file") or "").strip()
    try:
        attachment_id = ""
        if file_url:
            data, shown = _offer_upload(str(org.id), file_url, str(last.get("fileName") or ""))
            try:
                attachment_id = await baobab.upload_file(url, key, chat_id, shown, data)
            except Exception:
                await _release_outbound(db, org.id, message_id)
                raise
        await baobab.send_message(
            url, key, chat_id, text, request_id=message_id, attachment_id=attachment_id
        )
    except baobab.BaobabError as exc:
        log.warning("baobab outbound failed")
        if 400 <= exc.status < 500 and exc.status != 409:
            await _release_outbound(db, org.id, message_id)
        raise
    except Exception:
        log.exception("baobab outbound failed before accept")
        raise
    last["deliver"] = False
    last["sent"] = True
    fp = _out_fingerprint(chat_id, text)
    if not await _seen(db, org.id, fp):
        await _mark(db, org.id, fp, chat_id)
    await db.commit()
    return handle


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
