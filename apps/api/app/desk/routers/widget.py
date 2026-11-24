from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.desk.db import get_db
from app.desk.models import Agent, Channel, ChannelKind, Conversation, Organization
from app.desk.schemas import MessageOut, WidgetMessageIn, WidgetStartIn, WidgetStartOut
from app.desk.services.agent_runtime import ingest_user_message

router = APIRouter(prefix="/desk/public/widget", tags=["widget"])


@router.post("/start", response_model=WidgetStartOut)
async def widget_start(body: WidgetStartIn, db: AsyncSession = Depends(get_db)) -> WidgetStartOut:
    org = (
        await db.execute(select(Organization).where(Organization.public_key == body.public_key))
    ).scalar_one_or_none()
    if not org:
        raise HTTPException(404, "Invalid public key")

    channel = (
        await db.execute(
            select(Channel).where(
                Channel.org_id == org.id,
                Channel.kind == ChannelKind.web,
                Channel.is_active.is_(True),
            )
        )
    ).scalars().first()

    agent_id = channel.agent_id if channel else None
    if not agent_id:
        agent = (
            await db.execute(select(Agent).where(Agent.org_id == org.id, Agent.is_active.is_(True)))
        ).scalars().first()
        agent_id = agent.id if agent else None

    conv = Conversation(
        org_id=org.id,
        channel_id=channel.id if channel else None,
        agent_id=agent_id,
        channel_kind="web",
        contact_name=body.name,
        contact_email=body.email,
        contact_phone=body.phone,
        external_thread_id=f"web:{body.public_key}",
    )
    db.add(conv)
    await db.commit()
    await db.refresh(conv)
    return WidgetStartOut(conversation_id=conv.id, widget_token=conv.widget_token)


async def _conv_by_token(token: str, db: AsyncSession) -> Conversation:
    conv = (
        await db.execute(select(Conversation).where(Conversation.widget_token == token))
    ).scalar_one_or_none()
    if not conv:
        raise HTTPException(401, "Invalid widget token")
    return conv


@router.post("/{conversation_id}/messages", response_model=list[MessageOut])
async def widget_message(
    conversation_id: str,
    body: WidgetMessageIn,
    x_widget_token: str = Header(alias="X-Widget-Token"),
    db: AsyncSession = Depends(get_db),
) -> list[MessageOut]:
    conv = await _conv_by_token(x_widget_token, db)
    if conv.id != conversation_id:
        raise HTTPException(403, "Token mismatch")
    user_msg, assistant = await ingest_user_message(db, conversation=conv, content=body.content)
    out = [MessageOut.model_validate(user_msg)]
    if assistant:
        out.append(MessageOut.model_validate(assistant))
    return out


@router.get("/{conversation_id}/messages", response_model=list[MessageOut])
async def widget_history(
    conversation_id: str,
    x_widget_token: str = Header(alias="X-Widget-Token"),
    db: AsyncSession = Depends(get_db),
) -> list[MessageOut]:
    conv = await db.get(
        Conversation,
        conversation_id,
        options=[selectinload(Conversation.messages)],
    )
    if not conv or conv.widget_token != x_widget_token:
        raise HTTPException(401, "Invalid widget token")
    return [MessageOut.model_validate(m) for m in conv.messages]