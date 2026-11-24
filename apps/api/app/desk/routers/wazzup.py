"""WhatsApp ingress via Wazzup-compatible webhook payload."""

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.models import Channel, ChannelKind, Conversation
from app.desk.services.agent_runtime import ingest_user_message

router = APIRouter(prefix="/desk/webhooks", tags=["webhooks"])


@router.post("/wazzup/{channel_id}")
async def wazzup_webhook(
    channel_id: str,
    request: Request,
    x_wazzup_secret: str | None = Header(default=None, alias="X-Wazzup-Secret"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ch = await db.get(Channel, channel_id)
    if not ch or ch.kind != ChannelKind.whatsapp or not ch.is_active:
        raise HTTPException(404, "WhatsApp channel not found")
    expected = (ch.config or {}).get("webhook_secret")
    if expected and expected != x_wazzup_secret:
        raise HTTPException(401, "Invalid Wazzup secret")

    payload = await request.json()
    # Accept both Wazzup-like and simplified test payloads
    messages = payload.get("messages") or payload.get("data") or []
    if isinstance(messages, dict):
        messages = [messages]
    if not messages and payload.get("text"):
        messages = [payload]

    processed = 0
    for item in messages:
        text = item.get("text") or item.get("message") or item.get("body") or ""
        if isinstance(text, dict):
            text = text.get("body") or text.get("text") or ""
        if not text:
            continue
        chat_id = str(
            item.get("chatId")
            or item.get("chat_id")
            or item.get("from")
            or item.get("phone")
            or "unknown"
        )
        name = item.get("contactName") or item.get("name") or chat_id
        phone = item.get("phone") or (chat_id if chat_id.replace("+", "").isdigit() else "")

        conv = (
            await db.execute(
                select(Conversation).where(
                    Conversation.org_id == ch.org_id,
                    Conversation.external_thread_id == f"wa:{chat_id}",
                )
            )
        ).scalar_one_or_none()
        if not conv:
            conv = Conversation(
                org_id=ch.org_id,
                channel_id=ch.id,
                agent_id=ch.agent_id,
                channel_kind="whatsapp",
                contact_name=str(name),
                contact_phone=str(phone),
                external_thread_id=f"wa:{chat_id}",
            )
            db.add(conv)
            await db.commit()
            await db.refresh(conv)

        # Фон + deliver: ответ уходит клиенту обратно в WhatsApp (Wazzup API)
        await ingest_user_message(
            db,
            conversation=conv,
            content=str(text),
            meta={"wazzup": item, "chatId": chat_id},
            run_agent=True,
            wait_for_agent=False,
            deliver_outbound=True,
        )
        processed += 1

    return {"ok": True, "processed": processed}