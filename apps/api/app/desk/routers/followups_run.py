"""Manual follow-up runner for local MVP without Redis."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Followup, FollowupStatus, Message, MessageRole
from app.desk.services.agent_runtime import process_conversation_turn

router = APIRouter(prefix="/desk/followups", tags=["followups"])


@router.post("/run-due")
async def run_due(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    now = datetime.now(timezone.utc)
    due = (
        await db.execute(
            select(Followup).where(
                Followup.org_id == auth.org.id,
                Followup.status == FollowupStatus.scheduled,
                Followup.run_at <= now,
            )
        )
    ).scalars().all()
    done = 0
    for fu in due:
        db.add(
            Message(
                org_id=fu.org_id,
                conversation_id=fu.conversation_id,
                role=MessageRole.system,
                content=f"[followup] {fu.message_hint}",
                meta={"followup_id": fu.id},
            )
        )
        await db.commit()
        await process_conversation_turn(
            db, fu.conversation_id, trigger="followup", followup_hint=fu.message_hint
        )
        fu.status = FollowupStatus.done
        await db.commit()
        done += 1
    return {"processed": done}