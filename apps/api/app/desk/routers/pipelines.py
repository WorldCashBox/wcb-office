from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Lead, Pipeline, Stage
from app.desk.schemas import BoardOut, LeadMoveIn, LeadOut, PipelineOut
from app.desk.services.untaken import is_waiting, worked_conversation_ids

router = APIRouter(prefix="/desk/pipelines", tags=["pipelines"])


@router.get("", response_model=list[PipelineOut])
async def list_pipelines(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[Pipeline]:
    result = await db.execute(
        select(Pipeline)
        .where(Pipeline.org_id == auth.org.id)
        .options(selectinload(Pipeline.stages))
        .order_by(Pipeline.created_at)
    )
    return list(result.scalars().all())


@router.get("/board", response_model=BoardOut)
async def get_board(
    pipeline_id: str | None = None,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> BoardOut:
    q = (
        select(Pipeline)
        .where(Pipeline.org_id == auth.org.id)
        .options(selectinload(Pipeline.stages))
    )
    pipelines = (await db.execute(q)).scalars().all()
    if not pipelines:
        raise HTTPException(404, "No pipelines")
    pipeline = next((p for p in pipelines if p.id == pipeline_id), None) if pipeline_id else None
    if not pipeline:
        pipeline = next((p for p in pipelines if p.is_default), pipelines[0])

    leads = (
        await db.execute(select(Lead).where(Lead.pipeline_id == pipeline.id).order_by(Lead.updated_at.desc()))
    ).scalars().all()
    stages = sorted(pipeline.stages or [], key=lambda stage: stage.position)
    first = stages[0] if stages else None
    worked = await worked_conversation_ids(db, [lead.conversation_id or "" for lead in leads])
    now = datetime.now(timezone.utc)
    items: list[LeadOut] = []
    for lead in leads:
        item = LeadOut.model_validate(lead)
        item.waiting = is_waiting(lead, first, worked, now)
        items.append(item)
    return BoardOut(pipeline=PipelineOut.model_validate(pipeline), leads=items)


@router.post("/leads/{lead_id}/take", response_model=LeadOut)
async def take_lead(
    lead_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Lead:
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Lead not found")
    fields = dict(lead.fields) if isinstance(lead.fields, dict) else {}
    if not fields.get("takenAt"):
        fields["takenAt"] = int(datetime.now(timezone.utc).timestamp() * 1000)
        fields["takenBy"] = (auth.user.full_name or "").strip() or "Менеджер"
        lead.fields = fields
        flag_modified(lead, "fields")
        await db.commit()
        await db.refresh(lead)
    item = LeadOut.model_validate(lead)
    item.waiting = False
    return item


@router.patch("/leads/{lead_id}/move", response_model=LeadOut)
async def move_lead(
    lead_id: str,
    body: LeadMoveIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Lead:
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Lead not found")
    stage = await db.get(Stage, body.stage_id)
    if not stage or stage.pipeline_id != lead.pipeline_id:
        raise HTTPException(400, "Invalid stage")
    lead.stage_id = stage.id
    fields = dict(lead.fields or {}) if isinstance(lead.fields, dict) else {}
    slug = {
        "Новое обращение": "new",
        "Консультация": "qual",
        "Интерес": "solution",
        "Заявка на оборудование": "proposal",
        "Передано менеджеру": "invoice",
        "Успешно": "won",
        "Отказ": "lost",
    }.get(stage.name)
    current = str(fields.get("stage") or "")
    keep = {
        ("ticket", "Консультация"),
        ("deploy", "Передано менеджеру"),
    }
    if slug and (current, stage.name) not in keep:
        fields["stage"] = slug
        lead.fields = fields
        flag_modified(lead, "fields")
    await db.commit()
    await db.refresh(lead)
    return lead


@router.get("/leads", response_model=list[LeadOut])
async def list_leads(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[Lead]:
    result = await db.execute(select(Lead).where(Lead.org_id == auth.org.id).order_by(Lead.updated_at.desc()))
    return list(result.scalars().all())