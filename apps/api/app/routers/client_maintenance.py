"""Maintenance schedules and their immutable history."""
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_modules
from app.models import Client, ClientEquipment, Organization, OrganizationMembership, ClientMaintenanceCompletion as Completion
from app.models import ClientMaintenancePlan as Plan, User
from app.models import ClientMaintenanceIssue as Issue
from app.routers.clients import _access, _equipment_or_404, _log, _member_or_422, _names
from app.services import audit
from app.services.maintenance import validate_automation, task_member
from app.services.clients import access as acl

router = APIRouter(prefix="/client-maintenance", tags=["client-maintenance"],
                   dependencies=[Depends(require_modules("clients"))])


def today() -> date:
    # WCB's working timezone; dates have no UTC conversion.
    return datetime.now(timezone(timedelta(hours=5))).date()


def next_occurrence(due: date, months: int, anchor: int) -> date:
    month = due.year * 12 + due.month - 1 + months
    year, month = divmod(month, 12)
    return date(year, month + 1, min(anchor, monthrange(year, month + 1)[1]))


class PlanInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    client_id: str
    title: str = Field(min_length=1, max_length=255)
    equipment_id: str | None = None
    next_date: date
    interval_months: Literal[0, 1, 3, 6, 12] = 0
    prepare_days: int = Field(default=3, ge=0, le=90)
    responsible_id: str | None = None
    checklist: list[str] = Field(default_factory=list, max_length=50)
    note: str = Field(default="", max_length=5000)
    auto_tasks: bool = False
    department: Literal["engineering", "managers", "development", "marketing"] | None = None

    @field_validator("client_id", "equipment_id", "responsible_id")
    @classmethod
    def valid_id(cls, value):
        return str(UUID(value)) if value is not None else None

    @field_validator("next_date")
    @classmethod
    def valid_date(cls, value):
        if not 2000 <= value.year <= 2099:
            raise ValueError("Дата должна быть между 2000 и 2099 годом")
        return value

    @field_validator("checklist")
    @classmethod
    def valid_checklist(cls, value):
        value = [s.strip() for s in value]
        if any(not s or len(s) > 255 for s in value):
            raise ValueError("Пункт чек-листа должен содержать от 1 до 255 символов")
        return value


class PlanEdit(PlanInput):
    version: int = Field(ge=1)
    status: Literal["active", "paused", "archived"] = "active"


class CompleteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1)
    scheduled_date: date
    completed_date: date
    checked: list[int] = Field(default_factory=list, max_length=50)
    note: str = Field(default="", max_length=5000)


async def commit(db):
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Эта работа уже зафиксирована. Обновите список.") from None


async def get_plan(db, access, plan_id, need="read"):
    q = select(Plan).where(Plan.id == str(plan_id), Plan.org_id == access.org_id)
    if need == "write":
        q = q.with_for_update()
    p = (await db.execute(q)).scalar_one_or_none()
    if p is None:
        raise HTTPException(404, "Работа не найдена")
    c = await acl.get_client(db, access, p.client_id, need)
    return p, c


async def validate_links(db, access, client, payload):
    if payload.equipment_id:
        equipment = await _equipment_or_404(db, client, payload.equipment_id)
        if equipment.status == "decommissioned":
            raise HTTPException(422, "Оборудование списано. Выберите другое.")
    if payload.responsible_id:
        await _member_or_422(db, access, payload.responsible_id)


async def serialize(db, access, rows):
    ids = [p.id for p, c in rows]
    issues = (await db.execute(select(Issue).join(Plan, Plan.id == Issue.plan_id).where(
        Issue.plan_id.in_(ids), Issue.org_id == access.org_id, Issue.scheduled_date == Plan.next_date))).scalars().all() if ids else []
    by_date = {(i.plan_id, i.scheduled_date): i for i in issues}
    names = await _names(db, {p.responsible_id for p, c in rows})
    equipment_ids = {p.equipment_id for p, c in rows if p.equipment_id}
    equipment = (await db.execute(select(ClientEquipment).where(
        ClientEquipment.id.in_(equipment_ids), ClientEquipment.org_id == access.org_id))).scalars().all() if equipment_ids else []
    eq = {e.id: f"{e.name}{' / ' + e.serial_number if e.serial_number else ''}" for e in equipment}
    result = []
    for p, c in rows:
        grant = await acl.grant_of(db, access, c.id)
        state = p.status
        if state == "active":
            state = "overdue" if p.next_date < today() else "prepare" if p.next_date - timedelta(days=p.prepare_days) <= today() else "scheduled"
        result.append({**{k: getattr(p, k) for k in (
            "id", "client_id", "equipment_id", "title", "next_date", "interval_months", "prepare_days",
            "responsible_id", "checklist", "note", "status", "version", "auto_tasks", "department", "automation_error")},
            "client_name": c.name, "equipment_name": eq.get(p.equipment_id, ""),
            "responsible_name": names.get(p.responsible_id, ""), "state": state,
            "prepare_date": p.next_date - timedelta(days=p.prepare_days),
            "issue": issue_out(by_date.get((p.id, p.next_date))),
            "can_edit": access.allows(owner_id=c.owner_id, grant=grant, need="write")})
    return result


def issue_out(issue):
    if issue is None:
        return None
    return {"status": issue.status, "task_state": issue.task_state, "error": issue.error, "attempts": issue.attempts,
            "task_url": f"/tasks?card={issue.task_id}&department={issue.payload['department']}" if issue.task_id else None}


async def open_issue(db, p):
    return (await db.execute(select(Issue).where(Issue.plan_id == p.id, Issue.scheduled_date == p.next_date,
        Issue.status != "done"))).scalar_one_or_none()


@router.get("/responsibles")
async def eligible_responsibles(department: Literal["engineering", "managers", "development", "marketing"],
                               access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(User).join(OrganizationMembership, OrganizationMembership.user_id == User.id)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .where(Organization.slug == access.org_id, Organization.status == "active", User.deleted_at.is_(None),
               OrganizationMembership.status == "active").order_by(User.name))).scalars().all()
    result = []
    for person in rows:
        try:
            await task_member(db, access.org_id, person.id, department)
        except HTTPException as exc:
            if exc.status_code != 422:
                raise
            continue
        result.append({"id": person.id, "name": person.name, "email": person.email})
    return result


@router.get("")
async def list_plans(client_id: UUID | None = None, state: Literal["active", "paused", "completed", "archived", "all"] = "active",
                     due_before: date | None = None, limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
                     access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    if client_id:
        client_id = str(client_id)
        await acl.get_client(db, access, client_id)
    q = select(Plan, Client).join(Client, Client.id == Plan.client_id).where(Plan.org_id == access.org_id, access.clause())
    if client_id:
        q = q.where(Plan.client_id == client_id)
    if state != "all":
        q = q.where(Plan.status == state)
    if due_before:
        q = q.where(Plan.next_date <= due_before)
    total = (await db.execute(select(func.count()).select_from(q.subquery()))).scalar_one()
    rows = (await db.execute(q.order_by(Plan.next_date, Plan.id).limit(limit).offset(offset))).all()
    return {"items": await serialize(db, access, rows), "total": total}


@router.post("", status_code=201)
async def create_plan(payload: PlanInput, access: acl.ClientAccess = Depends(_access),
                      db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    c = await acl.get_client(db, access, payload.client_id, "write")
    await validate_links(db, access, c, payload)
    await validate_automation(db, access, payload, user)
    p = Plan(**payload.model_dump(), org_id=access.org_id, anchor_day=payload.next_date.day, created_by=user.id)
    if payload.auto_tasks:
        p.automation_by = user.id
    db.add(p)
    await db.flush()
    await _log(db, c, user, f"Запланирована работа: {p.title}", {"maintenance_plan_id": p.id})
    await audit.record(db, action="maintenance.create", actor=user, entity_type="maintenance_plan", entity_id=p.id)
    await commit(db)
    return (await serialize(db, access, [(p, c)]))[0]


async def change(db, p, version, values):
    result = await db.execute(update(Plan).where(Plan.id == p.id, Plan.org_id == p.org_id, Plan.version == version)
                              .values(**values, version=version + 1).execution_options(synchronize_session=False))
    if result.rowcount != 1:
        await db.rollback()
        raise HTTPException(409, "Работу уже изменили. Обновите список и повторите действие.")


@router.put("/{plan_id}")
async def edit_plan(plan_id: UUID, payload: PlanEdit, access: acl.ClientAccess = Depends(_access),
                    db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p, c = await get_plan(db, access, plan_id, "write")
    if payload.client_id != p.client_id:
        raise HTTPException(422, "Клиента работы нельзя изменить")
    await validate_links(db, access, c, payload)
    issue = await open_issue(db, p)
    if issue and issue.status == "pending" and issue.attempts == 0:
        await db.delete(issue)  # No HTTP delivery was attempted; the edited plan gets a fresh outbox.
        issue = None
    if issue:
        frozen = ("title", "next_date", "equipment_id", "responsible_id", "department", "checklist", "note", "interval_months")
        if payload.status == "archived" or any(getattr(payload, k) != getattr(p, k) for k in frozen):
            raise HTTPException(409, "Заявка уже готовится или выпущена. Завершите её в задачах; расписание можно поставить на паузу.")
    if not issue:
        await validate_automation(db, access, payload, user)
    if p.status == "completed":
        raise HTTPException(409, "Работа завершена. Создайте новое расписание.")
    values = payload.model_dump(exclude={"version"})
    values["automation_error"] = None
    if payload.auto_tasks and not issue:
        values["automation_by"] = user.id
    if p.next_date != payload.next_date:
        recorded = (await db.execute(select(Completion.id).where(
            Completion.plan_id == p.id, Completion.scheduled_date == payload.next_date))).first()
        if recorded:
            raise HTTPException(409, "На эту плановую дату выполнение уже записано. Выберите другую дату.")
        values["anchor_day"] = payload.next_date.day
    await change(db, p, payload.version, values)
    await _log(db, c, user, f"Изменено расписание: {payload.title}", {"maintenance_plan_id": p.id})
    await audit.record(db, action="maintenance.update", actor=user, entity_type="maintenance_plan", entity_id=p.id)
    await commit(db)
    await db.refresh(p)
    return (await serialize(db, access, [(p, c)]))[0]


@router.get("/{plan_id}/history")
async def history(plan_id: UUID, limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0),
                  access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    p, c = await get_plan(db, access, plan_id)
    q = select(Completion).where(Completion.plan_id == p.id, Completion.org_id == access.org_id)
    rows = (await db.execute(q.order_by(Completion.created_at.desc(), Completion.id).limit(limit).offset(offset))).scalars().all()
    names = await _names(db, {r.recorded_by for r in rows})
    return {"items": [{**{k: getattr(r, k) for k in ("id", "scheduled_date", "completed_date", "snapshot", "note", "created_at")},
                       "recorded_by_name": names.get(r.recorded_by, "")} for r in rows],
            "total": (await db.execute(select(func.count()).select_from(q.subquery()))).scalar_one()}


@router.post("/{plan_id}/complete")
async def complete(plan_id: UUID, payload: CompleteInput, access: acl.ClientAccess = Depends(_access),
                   db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    p, c = await get_plan(db, access, plan_id, "write")
    issue = await open_issue(db, p)
    if issue and issue.task_state != "missing":
        raise HTTPException(409, "Для этой даты уже готовится заявка. Зафиксируйте выполнение в задачах.")
    if issue and not payload.note.strip():
        raise HTTPException(422, "Укажите результат и причину ручного завершения удалённой заявки")
    if p.version != payload.version or p.next_date != payload.scheduled_date or p.status != "active":
        raise HTTPException(409, "Расписание изменилось. Обновите список.")
    if payload.completed_date > today() or payload.completed_date.year < 2000:
        raise HTTPException(422, "Укажите прошедшую или сегодняшнюю дату выполнения")
    if sorted(payload.checked) != list(range(len(p.checklist))):
        raise HTTPException(422, "Отметьте все пункты чек-листа")
    if p.interval_months:
        next_date = next_occurrence(p.next_date, p.interval_months, p.anchor_day)
        if next_date.year > 2099:
            raise HTTPException(422, "Следующая дата выходит за 2099 год. Измените расписание.")
        values = {"next_date": next_date}
    else:
        values = {"status": "completed"}
    # CAS and history are committed together: retries and concurrent completions cannot advance twice.
    await change(db, p, payload.version, values)
    if issue:
        issue.status = "done"
        issue.error = None
        await db.execute(update(Plan).where(Plan.id == p.id).values(automation_error=None))
    current = (await serialize(db, access, [(p, c)]))[0]
    snapshot = {k: current[k] for k in ("title", "equipment_name", "responsible_name", "checklist")}
    db.add(Completion(org_id=access.org_id, plan_id=p.id, scheduled_date=p.next_date,
                      completed_date=payload.completed_date, recorded_by=user.id, snapshot=snapshot, note=payload.note))
    await _log(db, c, user, f"Зафиксировано выполнение: {p.title}",
               {"maintenance_plan_id": p.id, "scheduled_date": p.next_date.isoformat(), "completed_date": payload.completed_date.isoformat()})
    await audit.record(db, action="maintenance.complete", actor=user, entity_type="maintenance_plan", entity_id=p.id)
    await commit(db)
    await db.refresh(p)
    return (await serialize(db, access, [(p, c)]))[0]
