from __future__ import annotations

import logging
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import Channel, ChannelKind, Conversation

logger = logging.getLogger(__name__)


async def deliver_to_channel(
    db: AsyncSession,
    conversation: Conversation,
    text: str,
) -> dict[str, Any]:
    """Send a reply to the client's channel when outbound is configured."""
    text = (text or "").strip()
    if not text:
        return {"ok": False, "reason": "empty"}

    kind = (conversation.channel_kind or "").lower()
    ch: Channel | None = None
    if conversation.channel_id:
        ch = await db.get(Channel, conversation.channel_id)
    if not ch:
        try:
            kind_enum = ChannelKind(kind)
        except ValueError:
            kind_enum = ChannelKind.web
        ch = (
            await db.execute(
                select(Channel).where(
                    Channel.org_id == conversation.org_id,
                    Channel.kind == kind_enum,
                    Channel.is_active.is_(True),
                )
            )
        ).scalars().first()

    thread = conversation.external_thread_id or ""
    if thread.startswith("bb:"):
        return await _send_baobab(db, conversation, text)
    if kind == "telegram" or (ch and ch.kind == ChannelKind.telegram):
        return await _send_telegram(conversation, ch, text)
    if kind == "whatsapp" or (ch and ch.kind == ChannelKind.whatsapp):
        return await _send_wazzup(conversation, ch, text)
    if kind == "email" or (ch and ch.kind == ChannelKind.email):
        return await _send_email(conversation, ch, text)
    if kind == "web":
        # Widget gets reply in the same HTTP response — nothing to push.
        return {"ok": True, "channel": "web", "mode": "sync_response"}
    return {"ok": False, "reason": "unsupported_channel", "channel": kind}


async def _send_baobab(db: AsyncSession, conversation: Conversation, text: str) -> dict[str, Any]:
    from app.desk.models import Organization
    from app.desk.services import baobab

    org = await db.get(Organization, conversation.org_id)
    url, key = baobab.credentials(org)
    chat_id = conversation.external_thread_id[3:]
    if not key or not chat_id:
        return {"ok": False, "reason": "missing_credentials", "channel": "baobab"}
    try:
        await baobab.send_message(url, key, chat_id, text)
        return {"ok": True, "channel": "baobab"}
    except Exception as exc:
        logger.warning("baobab outbound failed: %s", exc)
        return {"ok": False, "reason": "baobab", "channel": "baobab"}


async def _send_telegram(
    conversation: Conversation,
    ch: Channel | None,
    text: str,
) -> dict[str, Any]:
    cfg = (ch.config if ch else {}) or {}
    bot_token = cfg.get("bot_token")
    chat_id = None
    if conversation.external_thread_id.startswith("tg:"):
        chat_id = conversation.external_thread_id[3:]
    if not bot_token or not chat_id:
        logger.info("telegram outbound skipped: missing token or chat_id")
        return {"ok": False, "reason": "missing_credentials", "channel": "telegram"}
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"https://api.telegram.org/bot{bot_token}/sendMessage",
                json={"chat_id": chat_id, "text": text},
            )
            resp.raise_for_status()
        return {"ok": True, "channel": "telegram"}
    except Exception as exc:
        logger.warning("telegram outbound failed: %s", exc)
        return {"ok": False, "reason": str(exc), "channel": "telegram"}


async def _send_wazzup(
    conversation: Conversation,
    ch: Channel | None,
    text: str,
) -> dict[str, Any]:
    cfg = (ch.config if ch else {}) or {}
    api_key = cfg.get("api_key") or cfg.get("wazzup_api_key")
    channel_id = cfg.get("channel_id") or cfg.get("wazzup_channel_id")
    raw_chat = conversation.external_thread_id or conversation.contact_phone or ""
    chat_id = raw_chat.replace("wa:", "").strip()
    # Wazzup expects phone like 79001234567 for whatsapp
    if chat_id.startswith("+"):
        chat_id = chat_id[1:]
    if not api_key or not channel_id or not chat_id:
        logger.info("whatsapp outbound skipped: missing credentials")
        return {"ok": False, "reason": "missing_credentials", "channel": "whatsapp"}
    base = (cfg.get("api_base") or "https://api.wazzup24.com/v3").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{base}/message",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "channelId": channel_id,
                    "chatId": chat_id,
                    "chatType": cfg.get("chat_type") or "whatsapp",
                    "text": text,
                },
            )
            if resp.status_code >= 400:
                logger.warning("whatsapp outbound %s: %s", resp.status_code, resp.text[:300])
                resp.raise_for_status()
        return {"ok": True, "channel": "whatsapp", "chatId": chat_id}
    except Exception as exc:
        logger.warning("whatsapp outbound failed: %s", exc)
        return {"ok": False, "reason": str(exc), "channel": "whatsapp"}


async def _send_email(
    conversation: Conversation,
    ch: Channel | None,
    text: str,
) -> dict[str, Any]:
    cfg = (ch.config if ch else {}) or {}
    host = cfg.get("smtp_host")
    user = cfg.get("smtp_user")
    password = cfg.get("smtp_password")
    to_addr = conversation.contact_email
    if not host or not user or not password or not to_addr:
        logger.info("email outbound skipped: missing credentials")
        return {"ok": False, "reason": "missing_credentials", "channel": "email"}
    try:
        import smtplib
        from email.message import EmailMessage

        msg = EmailMessage()
        msg["Subject"] = cfg.get("subject") or "WorldCashbox"
        msg["From"] = cfg.get("from_email") or user
        msg["To"] = to_addr
        msg.set_content(text)
        port = int(cfg.get("smtp_port") or 587)
        with smtplib.SMTP(host, port, timeout=30) as smtp:
            smtp.starttls()
            smtp.login(user, password)
            smtp.send_message(msg)
        return {"ok": True, "channel": "email"}
    except Exception as exc:
        logger.warning("email outbound failed: %s", exc)
        return {"ok": False, "reason": str(exc), "channel": "email"}
