from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.access import can_see_department
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, Conversation, Handoff, HandoffStatus
from app.desk.schemas import HandoffOut

router = APIRouter(prefix="/desk/handoffs", tags=["handoffs"])


async def _handoff_department(db: AsyncSession, h: Handoff) -> str:
    conv = await db.get(Conversation, h.conversation_id)
    if not conv or not conv.agent_id:
        return "sales"
    agent = await db.get(Agent, conv.agent_id)
    return (agent.department if agent else None) or "sales"


@router.get("", response_model=list[HandoffOut])
async def list_handoffs(
    status: str | None = None,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[Handoff]:
    q = select(Handoff).where(Handoff.org_id == auth.org.id).order_by(Handoff.created_at.desc())
    if status:
        q = q.where(Handoff.status == HandoffStatus(status))
    rows = list((await db.execute(q)).scalars().all())
    out = []
    for h in rows:
        if can_see_department(auth, await _handoff_department(db, h)):
            out.append(h)
    return out


@router.post("/{handoff_id}/claim", response_model=HandoffOut)
async def claim_handoff(
    handoff_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Handoff:
    h = await db.get(Handoff, handoff_id)
    if not h or h.org_id != auth.org.id:
        raise HTTPException(404, "Handoff not found")
    if not can_see_department(auth, await _handoff_department(db, h)):
        raise HTTPException(403, "Нет доступа к эскалациям другой сферы")
    h.status = HandoffStatus.claimed
    h.assigned_user_id = auth.user.id
    conv = await db.get(Conversation, h.conversation_id)
    if conv:
        conv.human_takeover = True
        conv.agent_paused = True
    await db.commit()
    await db.refresh(h)
    return h
