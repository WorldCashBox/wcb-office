from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.models import Channel, ChannelKind, Conversation
from app.desk.services.agent_runtime import ingest_user_message

router = APIRouter(prefix="/desk/webhooks", tags=["webhooks"])


@router.post("/telegram/{channel_id}")
async def telegram_webhook(
    channel_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    ch = await db.get(Channel, channel_id)
    if not ch or ch.kind != ChannelKind.telegram or not ch.is_active:
        raise HTTPException(404, "Channel not found")

    payload = await request.json()
    message = payload.get("message") or payload.get("edited_message")
    if not message:
        return {"ok": True}

    chat = message.get("chat") or {}
    text = message.get("text") or message.get("caption") or ""
    if not text:
        return {"ok": True}

    chat_id = str(chat.get("id"))
    from_user = message.get("from") or {}
    name = " ".join(
        filter(None, [from_user.get("first_name"), from_user.get("last_name")])
    ) or chat.get("username") or "Telegram user"

    conv = (
        await db.execute(
            select(Conversation).where(
                Conversation.org_id == ch.org_id,
                Conversation.external_thread_id == f"tg:{chat_id}",
            )
        )
    ).scalar_one_or_none()

    if not conv:
        conv = Conversation(
            org_id=ch.org_id,
            channel_id=ch.id,
            agent_id=ch.agent_id,
            channel_kind="telegram",
            contact_name=name,
            external_thread_id=f"tg:{chat_id}",
        )
        db.add(conv)
        await db.commit()
        await db.refresh(conv)

    await ingest_user_message(
        db,
        conversation=conv,
        content=text,
        meta={"telegram_chat_id": chat_id, "update": payload.get("update_id")},
        run_agent=True,
        wait_for_agent=False,
        deliver_outbound=True,
    )

    return {"ok": True}