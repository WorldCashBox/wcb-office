from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import AgentRunLog, Conversation

router = APIRouter(prefix="/desk/logs", tags=["logs"])


class RunLogOut(BaseModel):
    id: str
    conversation_id: str
    agent_id: str | None
    prompt_version: str
    model: str
    tools_used: list
    latency_ms: int
    prompt_tokens: int
    completion_tokens: int
    created_at: str

    model_config = {"from_attributes": True}


@router.get("/conversations/{conversation_id}", response_model=list[RunLogOut])
async def conversation_logs(
    conversation_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[RunLogOut]:
    conv = await db.get(Conversation, conversation_id)
    if not conv or conv.org_id != auth.org.id:
        raise HTTPException(404, "Conversation not found")
    rows = (
        await db.execute(
            select(AgentRunLog)
            .where(AgentRunLog.conversation_id == conversation_id)
            .order_by(AgentRunLog.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [
        RunLogOut(
            id=r.id,
            conversation_id=r.conversation_id,
            agent_id=r.agent_id,
            prompt_version=r.prompt_version,
            model=r.model,
            tools_used=r.tools_used or [],
            latency_ms=r.latency_ms,
            prompt_tokens=r.prompt_tokens,
            completion_tokens=r.completion_tokens,
            created_at=r.created_at.isoformat(),
        )
        for r in rows
    ]