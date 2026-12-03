"""Инженерный отдел. Карточки отдела разработки этот модуль не открывает и не удаляет."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug
from app.models import EngineeringChecklist, EngineeringFns, EngineeringJob, EngineeringSkill, User
from app.services import notifications as notif_svc
from app.services.engineering_desk import KINDS, duration_minutes, place_start, probe_fns

router = APIRouter(prefix="/engineering", tags=["engineering"])

LEADERS = ("анищенко карина", "даниил")
KIND_LABEL = {
    "diagnostics": "Диагностика",
    "repair": "Ремонт",
    "registration": "Регистрация",
    "reregistration": "Перерегистрация",
}


class SkillIn(BaseModel):
    user_id: str
    skills: list[str] = Field(default_factory=list)


class ChecklistIn(BaseModel):
    title: str
    kind: str
    client_in_office: bool | None = None
    items: list[str] = Field(default_factory=list)


class JobIn(BaseModel):
    card_id: str
    title: str = ""
    kind: str
    client_in_office: bool = False
    amount: float = 0
    starts_at: datetime | None = None


class ScheduleIn(BaseModel):
    starts_at: datetime | None = None


class CommentIn(BaseModel):
    comment: str = ""


class MoreTimeIn(BaseModel):
    reason: str
    minutes: int = 30


class ResumeIn(BaseModel):
    yes: bool


class DoneIn(BaseModel):
    comment: str
    recommendations: str = ""
    use_ai: bool = False


def _kind(value: str) -> str:
    if value not in KINDS:
        raise HTTPException(400, "Неизвестный вид работ")
    return value


def _manage(user: User) -> None:
    if user.role not in {"admin", "integrator", "owner"}:
        raise HTTPException(403, "Недостаточно прав")


def _job_out(row: EngineeringJob, names: dict[str, str]) -> dict:
    return {
        "id": row.id,
        "cardId": row.card_id,
        "title": row.title,
        "kind": row.kind,
        "kindLabel": KIND_LABEL.get(row.kind, row.kind),
        "clientInOffice": row.client_in_office,
        "status": row.status,
        "assigneeId": row.assignee_id,
        "assigneeName": names.get(row.assignee_id or "", ""),
        "startsAt": row.starts_at.isoformat() if row.starts_at else None,
        "endsAt": row.ends_at.isoformat() if row.ends_at else None,
        "waitingComment": row.waiting_comment,
        "waitingSince": row.waiting_since.isoformat() if row.waiting_since else None,
        "completionComment": row.completion_comment,
        "recommendations": row.recommendations,
        "amount": row.amount,
        "kpi": row.kpi,
        "checklist": row.checklist or [],
        "timeReason": row.time_reason,
    }


async def _names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = (await db.execute(select(User).where(User.id.in_(ids)))).scalars().all()
    return {row.id: row.name for row in rows}


async def _skills_of(db: AsyncSession, org_id: str, user_id: str) -> set[str]:
    rows = (
        await db.execute(
            select(EngineeringSkill.skill).where(
                EngineeringSkill.org_id == org_id,
                EngineeringSkill.user_id == user_id,
            )
        )
    ).scalars().all()
    return set(rows)


async def _match_checklist(db: AsyncSession, org_id: str, kind: str, client_in_office: bool) -> list[str]:
    rows = (
        await db.execute(select(EngineeringChecklist).where(EngineeringChecklist.org_id == org_id, EngineeringChecklist.kind == kind))
    ).scalars().all()
    exact = [row for row in rows if row.client_in_office is client_in_office]
    picked = exact[0] if exact else next((row for row in rows if row.client_in_office is None), None)
    if picked is None:
        return []
    return [str(item).strip() for item in (picked.items or []) if str(item).strip()]


async def _notify_leaders(db: AsyncSession, org_id: str, title: str, body: str, card_id: str) -> None:
    users = (await db.execute(select(User).where(User.org_id == org_id, User.deleted_at.is_(None)))).scalars().all()
    targets = []
    for user in users:
        hay = f"{user.last_name} {user.first_name} {user.name}".lower()
        if any(needle in hay for needle in LEADERS):
            targets.append(user)
    for user in targets:
        await notif_svc.create(
            db,
            user_id=user.id,
            org_id=org_id,
            title=title,
            body=body,
            priority="high",
            source="engineering",
            entity_type="engineering_job",
            entity_id=card_id,
            entity_url="/tasks?department=engineering",
            idempotency_key=f"eng-block:{card_id}:{user.id}:{datetime.now(UTC).strftime('%Y%m%d%H')}",
        )


@router.get("/state")
async def state(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    jobs = (await db.execute(select(EngineeringJob).where(EngineeringJob.org_id == org_id))).scalars().all()
    names = await _names(db, {row.assignee_id for row in jobs if row.assignee_id})
    skills = (await db.execute(select(EngineeringSkill).where(EngineeringSkill.org_id == org_id))).scalars().all()
    lists = (await db.execute(select(EngineeringChecklist).where(EngineeringChecklist.org_id == org_id))).scalars().all()
    fns = (await db.execute(select(EngineeringFns).where(EngineeringFns.org_id == org_id))).scalar_one_or_none()
    now = datetime.now(UTC)
    prompts = [
        _job_out(row, names)
        for row in jobs
        if row.status == "waiting" and row.assignee_id == user.id and row.waiting_since and now - row.waiting_since >= timedelta(hours=4)
    ]
    by_person: dict[str, dict] = {}
    for row in jobs:
        key = row.assignee_id or ""
        bucket = by_person.setdefault(key, {"name": names.get(key, "Пул"), "active": 0, "waiting": 0, "done": 0, "kpi": 0})
        if row.status == "done":
            bucket["done"] += 1
            bucket["kpi"] += row.kpi or 0
        elif row.status == "waiting":
            bucket["waiting"] += 1
        elif row.status == "active":
            bucket["active"] += 1
    return {
        "canManage": user.role in {"admin", "integrator", "owner"},
        "mySkills": sorted(await _skills_of(db, org_id, user.id)),
        "fns": {"ok": bool(fns and fns.ok), "detail": fns.detail if fns else "Ещё не проверяли",
                "checkedAt": fns.checked_at.isoformat() if fns and fns.checked_at is not None else None},
        "jobs": [_job_out(row, names) for row in jobs],
        "prompts": prompts,
        "stats": list(by_person.values()),
        "skills": [{"userId": row.user_id, "skill": row.skill} for row in skills],
        "checklists": [
            {"id": row.id, "title": row.title, "kind": row.kind, "clientInOffice": row.client_in_office, "items": row.items or []}
            for row in lists
        ],
    }


@router.put("/skills")
async def save_skills(body: SkillIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    _manage(user)
    target = (await db.execute(select(User).where(User.id == body.user_id, User.org_id == org_id, User.deleted_at.is_(None)))).scalar_one_or_none()
    if target is None:
        raise HTTPException(404, "Сотрудник не найден")
    wanted = {_kind(item) for item in body.skills}
    current = (
        await db.execute(select(EngineeringSkill).where(EngineeringSkill.org_id == org_id, EngineeringSkill.user_id == target.id))
    ).scalars().all()
    for row in current:
        if row.skill not in wanted:
            await db.delete(row)
    have = {row.skill for row in current}
    for skill in wanted - have:
        db.add(EngineeringSkill(id=str(uuid4()), org_id=org_id, user_id=target.id, skill=skill))
    await db.commit()
    return {"ok": True}


@router.post("/checklists")
async def add_checklist(body: ChecklistIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    _manage(user)
    row = EngineeringChecklist(
        id=str(uuid4()),
        org_id=org_id,
        title=body.title.strip()[:200] or "Чек-лист",
        kind=_kind(body.kind),
        client_in_office=body.client_in_office,
        items=[item.strip() for item in body.items if item.strip()][:40],
    )
    db.add(row)
    await db.commit()
    return {"id": row.id}


@router.delete("/checklists/{checklist_id}")
async def remove_checklist(checklist_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    _manage(user)
    row = await db.get(EngineeringChecklist, checklist_id)
    if row is None or row.org_id != org_id:
        raise HTTPException(404, "Чек-лист не найден")
    await db.delete(row)
    await db.commit()
    return {"ok": True}


@router.post("/jobs")
async def open_job(body: JobIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    kind = _kind(body.kind)
    existing = (
        await db.execute(select(EngineeringJob).where(EngineeringJob.org_id == org_id, EngineeringJob.card_id == body.card_id[:64]))
    ).scalar_one_or_none()
    if existing:
        return {"id": existing.id}
    fns = (await db.execute(select(EngineeringFns).where(EngineeringFns.org_id == org_id))).scalar_one_or_none()
    fns_down = bool(fns and not fns.ok and kind in {"registration", "reregistration"})
    checklist = await _match_checklist(db, org_id, kind, body.client_in_office)
    row = EngineeringJob(
        id=str(uuid4()),
        org_id=org_id,
        card_id=body.card_id[:64],
        title=body.title.strip()[:300],
        kind=kind,
        client_in_office=body.client_in_office,
        status="waiting" if fns_down else "pool",
        amount=max(0, body.amount),
        checklist=checklist,
        waiting_comment="ФНС не отвечает" if fns_down else "",
        waiting_since=datetime.now(UTC) if fns_down else None,
    )
    if body.starts_at and not fns_down:
        await _schedule(db, org_id, row, body.starts_at, None)
    db.add(row)
    await db.commit()
    return {"id": row.id, "cardId": row.card_id, "checklist": checklist, "startsAt": row.starts_at.isoformat() if row.starts_at else None, "endsAt": row.ends_at.isoformat() if row.ends_at else None}


async def _schedule(db: AsyncSession, org_id: str, row: EngineeringJob, requested: datetime | None, assignee_id: str | None) -> None:
    owner = assignee_id or row.assignee_id
    busy = []
    if owner:
        others = (
            await db.execute(
                select(EngineeringJob).where(
                    EngineeringJob.org_id == org_id,
                    EngineeringJob.assignee_id == owner,
                    EngineeringJob.id != row.id,
                    EngineeringJob.starts_at.is_not(None),
                    EngineeringJob.status.in_(("active", "waiting")),
                )
            )
        ).scalars().all()
        busy = [item.starts_at for item in others if item.starts_at]
    start = place_start(busy, requested)
    minutes = duration_minutes(row.kind, row.client_in_office)
    row.starts_at = start
    row.ends_at = start + timedelta(minutes=minutes)
    if owner and row.status == "pool":
        row.assignee_id = owner
        row.status = "active"


@router.post("/jobs/{job_id}/take")
async def take_job(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    skills = await _skills_of(db, org_id, user.id)
    if row.kind not in skills:
        raise HTTPException(403, "Нет подтверждённого навыка по этому виду работ")
    row.assignee_id = user.id
    row.status = "active"
    if row.starts_at is None:
        await _schedule(db, org_id, row, None, user.id)
    await db.commit()
    return {"ok": True, "cardId": row.card_id, "startsAt": row.starts_at.isoformat() if row.starts_at else None, "endsAt": row.ends_at.isoformat() if row.ends_at else None}


@router.post("/jobs/{job_id}/schedule")
async def schedule_job(job_id: str, body: ScheduleIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.assignee_id is None:
        skilled = (
            await db.execute(select(EngineeringSkill.user_id).where(EngineeringSkill.org_id == org_id, EngineeringSkill.skill == row.kind))
        ).scalars().all()
        if not skilled:
            raise HTTPException(400, "Нет инженера с навыком по этому виду работ")
        row.assignee_id = skilled[0]
    row.status = "active"
    await _schedule(db, org_id, row, body.starts_at, row.assignee_id)
    await db.commit()
    return {"cardId": row.card_id, "startsAt": row.starts_at.isoformat() if row.starts_at else None, "endsAt": row.ends_at.isoformat() if row.ends_at else None}


@router.post("/jobs/{job_id}/waiting")
async def wait_job(job_id: str, body: CommentIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    text = body.comment.strip()
    if not text:
        raise HTTPException(400, "Напишите, каких данных ждёте от клиента")
    row.status = "waiting"
    row.waiting_comment = text[:2000]
    row.waiting_since = datetime.now(UTC)
    await db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/resume")
async def resume_job(job_id: str, body: ResumeIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.assignee_id != user.id:
        raise HTTPException(403, "Вопрос адресован инженеру, за которым задача закреплена")
    if body.yes:
        row.status = "active"
        row.waiting_since = None
    else:
        row.waiting_since = datetime.now(UTC)
    await db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/blocked")
async def block_job(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    row.status = "pool"
    row.assignee_id = None
    row.starts_at = None
    row.ends_at = None
    await _notify_leaders(db, org_id, "Инженер не может выполнить задачу", row.title or "Задача инженерного отдела", row.card_id)
    await db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/more-time")
async def more_time(job_id: str, body: MoreTimeIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(400, "Укажите причину")
    extra = max(15, min(body.minutes, 240))
    base = row.ends_at or datetime.now(UTC)
    row.ends_at = base + timedelta(minutes=extra)
    row.time_reason = reason[:2000]
    await db.commit()
    return {"ok": True}


@router.post("/jobs/{job_id}/done")
async def finish_job(job_id: str, body: DoneIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    comment = body.comment.strip()
    if not comment:
        raise HTTPException(400, "Напишите, что было сделано")
    recommendations = body.recommendations.strip()
    row.completion_comment = comment[:4000]
    if body.use_ai and not recommendations:
        recommendations = await _draft_recommendations(row)
    if not recommendations:
        raise HTTPException(400, "Заполните рекомендации или попросите черновик агента")
    row.recommendations = recommendations[:4000]
    row.status = "done"
    row.kpi = round((row.amount or 0) * 0.1, 2)
    await db.commit()
    return {"kpi": row.kpi, "recommendations": row.recommendations}


@router.post("/fns/refresh")
async def refresh_fns(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = (await db.execute(select(EngineeringFns).where(EngineeringFns.org_id == org_id))).scalar_one_or_none()
    now = datetime.now(UTC)
    if row and now - row.checked_at < timedelta(minutes=5):
        return {"ok": row.ok, "detail": row.detail}
    ok, detail = await probe_fns()
    if row is None:
        row = EngineeringFns(id=str(uuid4()), org_id=org_id, ok=ok, detail=detail, checked_at=now)
        db.add(row)
    else:
        row.ok = ok
        row.detail = detail
        row.checked_at = now
    await db.commit()
    return {"ok": ok, "detail": detail}


async def _own_job(db: AsyncSession, org_id: str, job_id: str) -> EngineeringJob:
    row = await db.get(EngineeringJob, job_id)
    if row is None or row.org_id != org_id:
        raise HTTPException(404, "Задача не найдена")
    return row


async def _draft_recommendations(row: EngineeringJob) -> str:
    from app.desk.services.llm import LLMProvider

    provider = LLMProvider()
    if not provider.enabled:
        return ""
    points = "; ".join(str(item) for item in (row.checklist or [])[:12])
    try:
        reply = await provider.chat(
            [
                {"role": "system", "content": "Ты инженер WorldCashBox. Напиши короткие рекомендации клиенту по выполненной работе. Без внутренних пометок."},
                {"role": "user", "content": f"Работа: {KIND_LABEL.get(row.kind, row.kind)}. {row.title}. Чек-лист: {points or 'нет'}. Что сделано: {row.completion_comment}"},
            ],
            max_tokens=280,
            temperature=0.3,
        )
    except Exception:
        return ""
    return str(reply.get("content") or "").strip()[:4000]
