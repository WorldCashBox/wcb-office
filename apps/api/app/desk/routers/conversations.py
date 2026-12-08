import logging

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.desk.access import can_see_department, visible_departments
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, Conversation, Lead, Message, MessageRole, Organization, utcnow
from app.desk.schemas import (
    ConversationDetailOut,
    ConversationLeadOut,
    ConversationOut,
    MessageOut,
    OperatorMessageIn,
    TakeoverIn,
)
from app.desk.services.agent_runtime import ingest_user_message
from app.desk.services.outbound import deliver_to_channel

router = APIRouter(prefix="/desk/conversations", tags=["conversations"])
log = logging.getLogger(__name__)


def _conv_out(c: Conversation, last: str | None = None, agent_name: str | None = None) -> ConversationOut:
    return ConversationOut(
        id=c.id,
        channel_kind=c.channel_kind,
        contact_name=c.contact_name,
        contact_phone=c.contact_phone,
        contact_email=c.contact_email,
        agent_id=c.agent_id,
        agent_name=agent_name,
        lead_id=c.lead_id,
        agent_paused=c.agent_paused,
        human_takeover=c.human_takeover,
        updated_at=c.updated_at,
        last_message=last,
    )


async def _agent_name(db: AsyncSession, agent_id: str | None) -> str | None:
    if not agent_id:
        return None
    agent = await db.get(Agent, agent_id)
    return agent.name if agent else None


async def _conv_department(db: AsyncSession, c: Conversation) -> str:
    if not c.agent_id:
        return "sales"
    agent = await db.get(Agent, c.agent_id)
    return (agent.department if agent else None) or "sales"


async def _ensure_conv_access(db: AsyncSession, auth: AuthContext, c: Conversation | None) -> Conversation:
    if not c or c.org_id != auth.org.id:
        raise HTTPException(404, "Conversation not found")
    if not can_see_department(auth, await _conv_department(db, c)):
        raise HTTPException(403, "Нет доступа к диалогам другой сферы")
    return c


@router.get("", response_model=list[ConversationOut])
async def list_conversations(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[ConversationOut]:
    result = await db.execute(
        select(Conversation)
        .where(Conversation.org_id == auth.org.id)
        .options(selectinload(Conversation.messages))
        .order_by(Conversation.updated_at.desc())
    )
    depts = visible_departments(auth)
    out = []
    for c in result.scalars().all():
        if depts is not None and (await _conv_department(db, c)) not in depts:
            continue
        last = c.messages[-1].content if c.messages else None
        out.append(_conv_out(c, last, await _agent_name(db, c.agent_id)))
    return out


@router.get("/{conversation_id}", response_model=ConversationDetailOut)
async def get_conversation(
    conversation_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetailOut:
    result = await db.execute(
        select(Conversation)
        .where(Conversation.id == conversation_id)
        .options(selectinload(Conversation.messages))
    )
    c = await _ensure_conv_access(db, auth, result.scalar_one_or_none())
    msgs = list(c.messages or [])
    base = _conv_out(c, msgs[-1].content if msgs else None, await _agent_name(db, c.agent_id))
    lead_out = None
    if c.lead_id:
        lead = await db.get(Lead, c.lead_id)
        if lead:
            lead_out = ConversationLeadOut(
                id=lead.id,
                stage_id=lead.stage_id,
                contact_name=lead.contact_name or c.contact_name,
                contact_phone=lead.contact_phone or c.contact_phone,
                contact_email=lead.contact_email or c.contact_email,
                fields=dict(lead.fields or {}),
                last_message_preview=lead.last_message_preview or "",
            )
    return ConversationDetailOut(
        **base.model_dump(),
        messages=[MessageOut.model_validate(m) for m in msgs],
        lead=lead_out,
    )


@router.post("/{conversation_id}/messages", response_model=MessageOut)
async def operator_message(
    conversation_id: str,
    body: OperatorMessageIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Message:
    c = await _ensure_conv_access(db, auth, await db.get(Conversation, conversation_id))
    msg = Message(
        org_id=c.org_id,
        conversation_id=c.id,
        role=MessageRole.operator,
        content=body.content,
        meta={"user_id": auth.user.id},
    )
    db.add(msg)
    c.updated_at = utcnow()
    c.human_takeover = True
    c.agent_paused = True
    await db.commit()
    await db.refresh(msg)
    await deliver_to_channel(db, c, body.content)
    try:
        from app.desk.services.manager_study import mark_manager_study_dirty

        org = await db.get(Organization, c.org_id)
        if org is not None:
            await mark_manager_study_dirty(db, org)
    except Exception:
        log.exception("manager study dirty after operator message")
    return msg


@router.post("/{conversation_id}/takeover", response_model=ConversationOut)
async def takeover(
    conversation_id: str,
    body: TakeoverIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ConversationOut:
    c = await _ensure_conv_access(db, auth, await db.get(Conversation, conversation_id))
    c.human_takeover = body.human_takeover
    if body.pause_agent is None:
        c.agent_paused = body.human_takeover
    else:
        c.agent_paused = body.pause_agent
    c.updated_at = utcnow()
    await db.commit()
    await db.refresh(c)
    return _conv_out(c, agent_name=await _agent_name(db, c.agent_id))


@router.post("/{conversation_id}/simulate-user", response_model=ConversationDetailOut)
async def simulate_user(
    conversation_id: str,
    body: OperatorMessageIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetailOut:
    """Inject a user message; agent turn runs in background (survives page refresh)."""
    c = await _ensure_conv_access(db, auth, await db.get(Conversation, conversation_id))
    await ingest_user_message(
        db,
        conversation=c,
        content=body.content,
        run_agent=True,
        wait_for_agent=False,
    )
    return await get_conversation(conversation_id, auth, db)