from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Conversation, Followup, FollowupStatus
from app.desk.schemas import FollowupIn, FollowupOut

router = APIRouter(prefix="/desk/followups", tags=["followups"])


@router.get("", response_model=list[FollowupOut])
async def list_followups(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[Followup]:
    result = await db.execute(
        select(Followup).where(Followup.org_id == auth.org.id).order_by(Followup.run_at)
    )
    return list(result.scalars().all())


@router.post("", response_model=FollowupOut)
async def create_followup(
    body: FollowupIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Followup:
    conv = await db.get(Conversation, body.conversation_id)
    if not conv or conv.org_id != auth.org.id:
        raise HTTPException(404, "Conversation not found")
    fu = Followup(
        org_id=auth.org.id,
        conversation_id=body.conversation_id,
        lead_id=body.lead_id or conv.lead_id,
        run_at=body.run_at,
        message_hint=body.message_hint,
        status=FollowupStatus.scheduled,
    )
    db.add(fu)
    await db.commit()
    await db.refresh(fu)
    return fu


@router.post("/{followup_id}/cancel", response_model=FollowupOut)
async def cancel_followup(
    followup_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Followup:
    fu = await db.get(Followup, followup_id)
    if not fu or fu.org_id != auth.org.id:
        raise HTTPException(404, "Followup not found")
    fu.status = FollowupStatus.cancelled
    await db.commit()
    await db.refresh(fu)
    return fu