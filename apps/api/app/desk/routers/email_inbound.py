"""Inbound email webhook (ESP / forwarder → platform)."""

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.models import Channel, ChannelKind, Conversation
from app.desk.services.agent_runtime import ingest_user_message

router = APIRouter(prefix="/desk/webhooks", tags=["webhooks"])


class InboundEmail(BaseModel):
    to_address: str
    from_address: EmailStr
    subject: str = ""
    text: str
    message_id: str = ""


@router.post("/email/{channel_id}")
async def inbound_email(
    channel_id: str,
    body: InboundEmail,
    x_email_secret: str | None = Header(default=None, alias="X-Email-Secret"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    ch = await db.get(Channel, channel_id)
    if not ch or ch.kind != ChannelKind.email or not ch.is_active:
        raise HTTPException(404, "Email channel not found")
    expected = (ch.config or {}).get("inbound_secret")
    if expected and expected != x_email_secret:
        raise HTTPException(401, "Invalid email secret")

    thread = body.message_id or f"{body.from_address}:{body.subject}"
    conv = (
        await db.execute(
            select(Conversation).where(
                Conversation.org_id == ch.org_id,
                Conversation.external_thread_id == f"email:{thread}",
            )
        )
    ).scalar_one_or_none()
    if not conv:
        conv = Conversation(
            org_id=ch.org_id,
            channel_id=ch.id,
            agent_id=ch.agent_id,
            channel_kind="email",
            contact_name=str(body.from_address).split("@")[0],
            contact_email=str(body.from_address),
            external_thread_id=f"email:{thread}",
        )
        db.add(conv)
        await db.commit()
        await db.refresh(conv)

    content = body.text if not body.subject else f"Тема: {body.subject}\n\n{body.text}"
    await ingest_user_message(db, conversation=conv, content=content, run_agent=True)
    return {"ok": True, "conversation_id": conv.id}