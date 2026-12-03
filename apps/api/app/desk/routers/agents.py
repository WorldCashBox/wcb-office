from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.desk.access import require_admin
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import (
    Agent,
    AgentRunLog,
    Channel,
    Conversation,
    CrmRecord,
    DesktopTask,
    Lead,
    Organization,
    Pipeline,
    Stage,
)
from app.desk.schemas import AgentIn, AgentOut
from app.desk.seed_funnel import DEFAULT_STAGES

async def _admin_auth(auth: AuthContext = Depends(get_current_auth)) -> AuthContext:
    require_admin(auth)
    return auth


router = APIRouter(prefix="/desk/agents", tags=["agents"])


class AutoreplyIn(BaseModel):
    enabled: bool


class MessengerWriteIn(BaseModel):
    enabled: bool


def _org_settings(org: Organization | None) -> dict:
    return org.settings if org and isinstance(org.settings, dict) else {}


def _autoreply_on(org: Organization | None) -> bool:
    """Агенты активны: читают диалоги, готовят разбор/черновики."""
    return bool(_org_settings(org).get("agents_autoreply"))


def _messenger_write_on(org: Organization | None) -> bool:
    """Можно ли агентам самим писать клиентам в мессенджеры. По умолчанию выкл."""
    return bool(_org_settings(org).get("agents_messenger_write"))


@router.get("/autoreply")
async def get_autoreply(auth: AuthContext = Depends(_admin_auth)) -> dict[str, bool]:
    return {
        "enabled": _autoreply_on(auth.org),
        "messengerWrite": _messenger_write_on(auth.org),
    }


@router.put("/autoreply")
async def set_autoreply(
    body: AutoreplyIn,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    settings = dict(org.settings or {})
    settings["agents_autoreply"] = bool(body.enabled)
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    return {"enabled": bool(body.enabled), "messengerWrite": _messenger_write_on(org)}


@router.put("/messenger-write")
async def set_messenger_write(
    body: MessengerWriteIn,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    settings = dict(org.settings or {})
    settings["agents_messenger_write"] = bool(body.enabled)
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    return {"enabled": _autoreply_on(org), "messengerWrite": bool(body.enabled)}


@router.get("/manager-study")
async def get_manager_study(auth: AuthContext = Depends(_admin_auth)) -> dict:
    stored = _org_settings(auth.org).get("agents_manager_study")
    if not isinstance(stored, dict):
        return {"studied": False, "pairs": 0, "products": [], "prices": [], "brief": "", "updatedAt": None}
    return {
        "studied": True,
        "pairs": int(stored.get("pairs") or 0),
        "products": stored.get("products") or [],
        "prices": stored.get("prices") or [],
        "brief": str(stored.get("brief") or ""),
        "updatedAt": stored.get("updatedAt"),
        "sourceId": stored.get("sourceId"),
    }


@router.post("/manager-study")
async def run_manager_study(
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    from app.desk.services.manager_study import study_manager_dialogs

    return await study_manager_dialogs(db, org, force=True)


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


@router.delete("/{agent_id}", status_code=204, response_class=Response)
async def delete_agent(
    agent_id: str,
    auth: AuthContext = Depends(_admin_auth),
    db: AsyncSession = Depends(get_db),
) -> Response:
    agent = await db.get(Agent, agent_id)
    if not agent or agent.org_id != auth.org.id:
        raise HTTPException(404, "Agent not found")
    org_id = auth.org.id
    await db.execute(update(Channel).where(Channel.org_id == org_id, Channel.agent_id == agent.id).values(agent_id=None))
    await db.execute(
        update(Conversation).where(Conversation.org_id == org_id, Conversation.agent_id == agent.id).values(agent_id=None)
    )
    await db.execute(update(Lead).where(Lead.org_id == org_id, Lead.owner_agent_id == agent.id).values(owner_agent_id=None))
    await db.execute(
        update(AgentRunLog).where(AgentRunLog.org_id == org_id, AgentRunLog.agent_id == agent.id).values(agent_id=None)
    )
    await db.execute(
        update(DesktopTask).where(DesktopTask.org_id == org_id, DesktopTask.agent_id == agent.id).values(agent_id=None)
    )
    remembered = (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "removed_agents",
                CrmRecord.key == agent.name,
            )
        )
    ).scalar_one_or_none()
    if remembered is None:
        db.add(CrmRecord(org_id=org_id, bucket="removed_agents", key=agent.name, payload={}))
    await db.delete(agent)
    await db.commit()
    return Response(status_code=204)