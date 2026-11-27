from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.access import require_admin
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, Pipeline, Stage
from app.desk.schemas import AgentIn, AgentOut
from app.desk.seed_funnel import DEFAULT_STAGES

async def _admin_auth(auth: AuthContext = Depends(get_current_auth)) -> AuthContext:
    require_admin(auth)
    return auth


router = APIRouter(prefix="/desk/agents", tags=["agents"])


@router.get("", response_model=list[AgentOut])
async def list_agents(
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> list[Agent]:
    result = await db.execute(select(Agent).where(Agent.org_id == auth.org.id).order_by(Agent.created_at))
    return list(result.scalars().all())


@router.post("", response_model=AgentOut)
async def create_agent(
    body: AgentIn,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> Agent:
    data = body.model_dump()
    if data.get("audience") == "client" and not data.get("pipeline_id"):
        pipeline = Pipeline(org_id=auth.org.id, name=f"Воронка · {data['name']}", is_default=False)
        db.add(pipeline)
        await db.flush()
        for i, (stage_name, color, terminal) in enumerate(DEFAULT_STAGES):
            db.add(
                Stage(
                    pipeline_id=pipeline.id,
                    name=stage_name,
                    color=color,
                    position=i,
                    is_terminal=terminal,
                )
            )
        data["pipeline_id"] = pipeline.id
    agent = Agent(org_id=auth.org.id, **data)
    db.add(agent)
    await db.commit()
    await db.refresh(agent)
    return agent


@router.get("/{agent_id}", response_model=AgentOut)
async def get_agent(
    agent_id: str,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> Agent:
    agent = await db.get(Agent, agent_id)
    if not agent or agent.org_id != auth.org.id:
        raise HTTPException(404, "Agent not found")
    return agent


@router.patch("/{agent_id}", response_model=AgentOut)
async def update_agent(
    agent_id: str,
    body: AgentIn,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> Agent:
    agent = await db.get(Agent, agent_id)
    if not agent or agent.org_id != auth.org.id:
        raise HTTPException(404, "Agent not found")
    for k, v in body.model_dump().items():
        setattr(agent, k, v)
    await db.commit()
    await db.refresh(agent)
    return agent