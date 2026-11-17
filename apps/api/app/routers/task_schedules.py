"""Recurring Tasks: one scheduler/outbox, optional CRM links, no second completion flow."""
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, or_, func
from sqlalchemy.ext.asyncio import AsyncSession
from app.database import get_db
from app.dependencies import get_current_user, require_modules
from app.models import User, Client, ClientEquipment, ClientMaintenancePlan as Plan, ClientMaintenanceCompletion as Completion
from app.routers import client_maintenance as domain
from app.routers.workspaces import current_workspace
from app.services.maintenance import member_context, task_member, ROLE_DEPARTMENT
from app.services.clients import access as acl
from app.services import audit

router = APIRouter(prefix="/task-schedules", tags=["tasks"], dependencies=[Depends(require_modules("board"))])

class TaskOptions(BaseModel):
    priority: int = Field(3, ge=1, le=5)
    estimateMin: int | None = Field(None, ge=0, le=100000)
    assigneeIds: list[UUID] = Field(default_factory=list, max_length=20)
    projectIds: list[str] = Field(default_factory=list, max_length=50)
    tagIds: list[str] = Field(default_factory=list, max_length=50)
    customFieldValues: dict[str,str] = Field(default_factory=dict, max_length=50)

class ScheduleInput(domain.PlanInput):
    client_id: str | None = None
    task_options: TaskOptions = Field(default_factory=TaskOptions)
    auto_tasks: bool = True
    interval_months: int = Field(1, ge=1, le=12)

class ScheduleEdit(ScheduleInput):
    version: int = Field(ge=1)
    status: str = "active"

async def context(db, user):
    actor = await member_context(db, user.org_id, user.id)
    if actor is None or "board" not in actor.modules:
        raise HTTPException(403, "Нет доступа к задачам")
    policy = await current_workspace(db, actor)
    roles = {r.key for r in policy.roles}
    leader = actor.role in ("admin", "integrator") or bool(roles & {"leader", "administrator"})
    departments = {ROLE_DEPARTMENT[r] for r in roles if r in ROLE_DEPARTMENT}
    clause = Plan.org_id == actor.org_id
    if not leader:
        clause = clause & or_(Plan.created_by == actor.id, Plan.automation_by == actor.id,
                              Plan.responsible_id == actor.id, Plan.department.in_(departments))
    return actor, leader, clause

def can_edit(p, actor, leader):
    return leader or actor.id in {p.created_by, p.automation_by}

async def find(db, user, plan_id, write=False):
    actor, leader, clause = await context(db, user)
    q = select(Plan).where(clause, Plan.id == str(plan_id))
    p = (await db.execute(q.with_for_update() if write else q)).scalar_one_or_none()
    if not p:
        raise HTTPException(404, "Расписание не найдено")
    if write and not can_edit(p, actor, leader):
        raise HTTPException(403, "Изменить повторение может автор или руководитель")
    return p, actor, leader

async def serialize(db, p, actor, leader):
    c = await db.get(Client, p.client_id) if p.client_id else None
    equipment = await db.get(ClientEquipment, p.equipment_id) if p.equipment_id else None
    responsible = await db.get(User, p.responsible_id) if p.responsible_id else None
    issue = (await db.execute(select(domain.Issue).where(domain.Issue.plan_id == p.id,
        domain.Issue.scheduled_date == p.next_date))).scalar_one_or_none()
    return {**{k:getattr(p,k) for k in ("id","client_id","equipment_id","title","next_date","interval_months",
        "prepare_days","responsible_id","checklist","note","status","version","auto_tasks","department","automation_error","task_options")},
        "client_name": c.name if c else "", "equipment_name": equipment.name if equipment else "",
        "responsible_name": responsible.name if responsible else "", "prepare_date": p.next_date-domain.timedelta(days=p.prepare_days),
        "state": p.status if p.status != "active" else "overdue" if p.next_date < domain.today() else "scheduled",
        "can_edit": can_edit(p,actor,leader), "issue":domain.issue_out(issue)}

async def validate(db, actor, payload):
    if payload.interval_months not in (1,3,6,12):
        raise HTTPException(422, "Выберите период повторения")
    if not payload.department or not payload.responsible_id:
        raise HTTPException(422, "Выберите отдел и ответственного")
    await task_member(db, actor.org_id, actor.id)
    await task_member(db, actor.org_id, payload.responsible_id, payload.department)
    for uid in payload.task_options.assigneeIds:
        await task_member(db, actor.org_id, str(uid), payload.department)
    if payload.client_id:
        access = await acl.load_access(db, actor)
        c = await acl.get_client(db, access, payload.client_id, "write")
        await domain.validate_links(db, access, c, payload)
    elif payload.equipment_id:
        raise HTTPException(422, "Для оборудования выберите клиента")

@router.get("/responsibles")
async def responsibles(department: str, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    actor, _, _ = await context(db,user)
    if department not in ROLE_DEPARTMENT.values():
        raise HTTPException(422, "Выберите отдел")
    # Reuse the existing, tenant-scoped live eligibility query without requiring CRM access.
    from types import SimpleNamespace
    return await domain.eligible_responsibles(department, SimpleNamespace(org_id=actor.org_id), db)

@router.get("")
async def listing(client_id: UUID | None = None, state: str = "active", search: str = Query("",alias="q",max_length=255), limit: int = Query(50,ge=1,le=100),
                  offset: int = Query(0,ge=0), db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    actor, leader, clause = await context(db,user)
    q = select(Plan).where(clause)
    if client_id:
        q=q.where(Plan.client_id == str(client_id))
    if state != "all":
        q=q.where(Plan.status == state)
    if search.strip():
        q=q.where(Plan.title.ilike(f"%{search.strip()}%"))
    total=(await db.execute(select(func.count()).select_from(q.subquery()))).scalar_one()
    rows=(await db.execute(q.order_by(Plan.next_date,Plan.id).limit(limit).offset(offset))).scalars().all()
    return {"items":[await serialize(db,p,actor,leader) for p in rows], "total":total}

@router.get("/calendar/month")
async def calendar_month(year: int = Query(ge=2000, le=2099), month: int = Query(ge=1, le=12), department: str | None = None,
                         db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    from datetime import date
    from calendar import monthrange
    actor, leader, clause = await context(db, user)
    if department and department != "all":
        clause = clause & (Plan.department == department)
    start = date(year, month, 1)
    end = date(year, month, monthrange(year, month)[1])
    plans = (await db.execute(select(Plan).where(clause, Plan.status == "active",
        Plan.auto_tasks.is_(True), Plan.next_date <= end))).scalars().all()
    items = []
    for p in plans:
        due = p.next_date
        if p.interval_months <= 0:
            continue
        # Jump directly to the displayed month, preserving the original anchor day.
        distance = (year - due.year) * 12 + month - due.month
        jumps = max(0, distance // p.interval_months)
        if jumps:
            due = domain.next_occurrence(due, jumps * p.interval_months, p.anchor_day)
        while due <= end:
            if due >= start:
                # The issued occurrence already appears as an ordinary calendar task.
                issued = (await db.execute(select(domain.Issue.id).where(
                    domain.Issue.plan_id == p.id, domain.Issue.scheduled_date == due,
                    domain.Issue.task_id.is_not(None), domain.Issue.task_state != "missing"))).first()
                if not issued:
                    items.append({"schedule_id": p.id, "date": due.isoformat(), "title": p.title,
                                  "department": p.department})
            if due.year == 2099 and due.month + p.interval_months > 12:
                break
            due = domain.next_occurrence(due, p.interval_months, p.anchor_day)
    return {"items": items}

@router.get("/{plan_id}")
async def detail(plan_id: UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p,actor,leader=await find(db,user,plan_id)
    return await serialize(db,p,actor,leader)

@router.post("",status_code=201)
async def create(payload: ScheduleInput, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    actor, leader, _ = await context(db,user)
    await validate(db,actor,payload)
    p=Plan(**payload.model_dump(mode="json",exclude={"next_date"}), next_date=payload.next_date, org_id=actor.org_id,
        created_by=actor.id,automation_by=actor.id,anchor_day=payload.next_date.day)
    db.add(p)
    await db.flush()
    await audit.record(db,action="maintenance.create",actor=user,entity_type="maintenance_plan",entity_id=p.id)
    await domain.commit(db)
    return await serialize(db,p,actor,leader)

@router.put("/{plan_id}")
async def edit(plan_id: UUID, payload: ScheduleEdit, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p,actor,leader=await find(db,user,plan_id,True)
    if payload.client_id != p.client_id:
        raise HTTPException(422,"Связь с клиентом нельзя изменить после создания расписания")
    if payload.status not in ("active","paused","archived") or p.status == "completed":
        raise HTTPException(409,"Проверьте состояние расписания")
    issue=await domain.open_issue(db,p)
    if issue and issue.status=="pending" and issue.attempts==0:
        await db.delete(issue)
        issue=None
    values=payload.model_dump(mode="json",exclude={"version","next_date"})
    values["next_date"]=payload.next_date
    values["automation_error"]=None
    frozen=("title","client_id","next_date","equipment_id","responsible_id","department","checklist","note","interval_months","task_options")
    if issue and (payload.status=="archived" or any(values[k] != getattr(p,k) for k in frozen)):
        raise HTTPException(409,"Завершите текущую заявку перед изменением повторения. Сейчас можно поставить расписание на паузу.")
    if not issue:
        await validate(db,actor,payload)
        values["automation_by"]=actor.id
    if payload.next_date != p.next_date:
        if (await db.execute(select(Completion.id).where(Completion.plan_id==p.id,Completion.scheduled_date==payload.next_date))).first():
            raise HTTPException(409,"Эта дата уже выполнена")
        values["anchor_day"]=payload.next_date.day
    await domain.change(db,p,payload.version,values)
    await audit.record(db,action="maintenance.update",actor=user,entity_type="maintenance_plan",entity_id=p.id)
    await domain.commit(db)
    await db.refresh(p)
    return await serialize(db,p,actor,leader)

class StateInput(BaseModel):
    version: int = Field(ge=1)
    status: str

@router.patch("/{plan_id}/state")
async def state(plan_id: UUID, payload: StateInput, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p,actor,leader=await find(db,user,plan_id,True)
    if payload.status not in ("active","paused","archived") or p.status=="completed":
        raise HTTPException(422,"Выберите состояние расписания")
    issue=await domain.open_issue(db,p)
    if payload.status=="archived" and issue:
        if issue.task_state != "missing":
            raise HTTPException(409,"Сначала завершите текущую заявку. До этого расписание можно поставить на паузу.")
        issue.status="done"  # Cancel a deleted occurrence; never invent a completion record.
        issue.error=None
    if payload.status=="active":
        await task_member(db,actor.org_id,actor.id)
    await domain.change(db,p,payload.version,{"status":payload.status,**({"automation_error":None} if payload.status=="archived" else {})})
    await audit.record(db,action="maintenance.update",actor=user,entity_type="maintenance_plan",entity_id=p.id)
    await domain.commit(db)
    await db.refresh(p)
    return await serialize(db,p,actor,leader)

@router.get("/{plan_id}/history")
async def history(plan_id: UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p,_,_=await find(db,user,plan_id)
    rows=(await db.execute(select(Completion).where(Completion.plan_id==p.id,Completion.org_id==p.org_id)
        .order_by(Completion.created_at.desc()).limit(100))).scalars().all()
    return {"items":[{"id":h.id,"scheduled_date":h.scheduled_date,"completed_date":h.completed_date,"snapshot":h.snapshot} for h in rows]}
