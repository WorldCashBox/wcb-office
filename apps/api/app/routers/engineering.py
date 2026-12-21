"""Инженерный отдел. Карточки отдела разработки этот модуль не открывает и не удаляет."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import re

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug
from app.models import (
    EngineeringChecklist,
    EngineeringComment,
    EngineeringFns,
    EngineeringJob,
    EngineeringSkill,
    EngineeringSpecLine,
    FileLink,
    User,
)
from app.services import notifications as notif_svc
from app.services.engineering_desk import (
    KINDS,
    PRIORITIES,
    checklist_from_texts,
    duration_minutes,
    match_checklist,
    normalize_checklist,
    pick_least_busy,
    place_start,
    probe_fns,
)
from app.services.engineering_outbound import list_client_channels, notify_checklist, notify_done
from app.services.engineering_saby import lookup_saby_sum, scrub_saby_job_title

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
    accreditation: dict[str, bool] = Field(default_factory=dict)


class ChecklistIn(BaseModel):
    title: str
    kind: str
    client_in_office: bool | None = None
    items: list[str] = Field(default_factory=list)


class JobIn(BaseModel):
    card_id: str | None = None
    title: str = ""
    kind: str
    client_in_office: bool = False
    amount: float = 0
    starts_at: datetime | None = None
    priority: str = "normal"
    object_name: str = ""
    address: str = ""
    client_name: str = ""
    client_inn: str = ""
    skip_invoice: bool = False
    assignee_id: str | None = None
    parent_job_id: str | None = None
    description: str = ""


class JobPatchIn(BaseModel):
    title: str | None = None
    priority: str | None = None
    object_name: str | None = None
    address: str | None = None
    client_name: str | None = None
    amount: float | None = None
    kind: str | None = None
    client_in_office: bool | None = None
    skip_invoice: bool | None = None
    description: str | None = None


class ChecklistPatchIn(BaseModel):
    action: str
    item_id: str | None = None
    checklist_id: str | None = None
    text: str | None = None
    done: bool | None = None
    from_template: bool = False


class AmountIn(BaseModel):
    amount: float = 0


class ScheduleIn(BaseModel):
    starts_at: datetime | None = None


class CommentIn(BaseModel):
    comment: str = ""


class BodyIn(BaseModel):
    body: str = ""


class SpecIn(BaseModel):
    name: str
    unit: str = "шт"
    qty: float = 1
    note: str = ""


class MoreTimeIn(BaseModel):
    reason: str
    minutes: int = 30


class ResumeIn(BaseModel):
    yes: bool


class DoneIn(BaseModel):
    comment: str
    recommendations: str = ""
    use_ai: bool = False


class NotifyIn(BaseModel):
    conversation_id: str | None = None


def _kind(value: str) -> str:
    if value not in KINDS:
        raise HTTPException(400, "Неизвестный вид работ")
    return value


def _priority(value: str) -> str:
    if value not in PRIORITIES:
        raise HTTPException(400, "Неизвестный приоритет")
    return value


def _manage(user: User) -> None:
    if user.role not in {"admin", "integrator", "owner"}:
        raise HTTPException(403, "Недостаточно прав")


def _job_out(row: EngineeringJob, names: dict[str, str], *, extras: dict[str, Any] | None = None) -> dict:
    checklist = normalize_checklist(row.checklist)
    title = row.title or ""
    if row.saby_id:
        title = scrub_saby_job_title(title, client_name=row.client_name or "")
    payload = {
        "id": row.id,
        "cardId": row.card_id,
        "dealLeadId": crm_lead_id(row.card_id),
        "title": title,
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
        "checklist": checklist,
        "checklistDone": sum(1 for item in checklist if item.get("done")),
        "checklistTotal": len(checklist),
        "timeReason": row.time_reason,
        "sabyId": row.saby_id,
        "sabyInn": row.saby_inn or "",
        "sabyTitle": scrub_saby_job_title(row.saby_title or title, client_name=row.client_name or "") if row.saby_id else (row.saby_title or ""),
        "clientId": row.client_id,
        "deliveryNote": row.delivery_note or "",
        "parentJobId": row.parent_job_id,
        "priority": row.priority or "normal",
        "objectName": row.object_name or "",
        "address": row.address or "",
        "clientName": row.client_name or "",
        "description": getattr(row, "description", "") or "",
        "skipInvoice": bool(getattr(row, "skip_invoice", False)),
        "sourceAt": row.source_at.isoformat() if getattr(row, "source_at", None) else None,
        "createdAt": row.created_at.isoformat() if row.created_at else None,
        "sourceLabel": "Реализация СБИС" if row.saby_id else "",
        "shortId": (row.id or "")[:8],
    }
    if extras:
        payload.update(extras)
    return payload


def _comment_out(row: EngineeringComment, names: dict[str, str]) -> dict:
    return {
        "id": row.id,
        "jobId": row.job_id,
        "userId": row.user_id,
        "userName": names.get(row.user_id, ""),
        "body": row.body,
        "createdAt": row.created_at.isoformat() if row.created_at else None,
    }


def _spec_out(row: EngineeringSpecLine) -> dict:
    return {
        "id": row.id,
        "jobId": row.job_id,
        "name": row.name,
        "unit": row.unit,
        "qty": row.qty,
        "note": row.note,
        "createdAt": row.created_at.isoformat() if row.created_at else None,
    }


async def _names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = (await db.execute(select(User).where(User.id.in_(ids)))).scalars().all()
    return {row.id: row.name for row in rows}


async def _skills_of(db: AsyncSession, org_id: str, user_id: str, *, accredited_only: bool = False) -> set[str]:
    stmt = select(EngineeringSkill).where(
        EngineeringSkill.org_id == org_id,
        EngineeringSkill.user_id == user_id,
    )
    rows = (await db.execute(stmt)).scalars().all()
    if accredited_only:
        return {row.skill for row in rows if row.accredited}
    return {row.skill for row in rows}


async def _notify_leaders(
    db: AsyncSession,
    org_id: str,
    title: str,
    body: str,
    card_id: str,
    *,
    kind: str = "block",
) -> None:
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
            idempotency_key=f"eng-{kind}:{card_id}:{user.id}:{datetime.now(UTC).strftime('%Y%m%d%H')}",
        )


async def _notify_assignee_done(db: AsyncSession, org_id: str, row: EngineeringJob) -> None:
    if not row.assignee_id:
        return
    await notif_svc.create(
        db,
        user_id=row.assignee_id,
        org_id=org_id,
        title="Инженерная задача закрыта",
        body=f"{row.title or KIND_LABEL.get(row.kind, row.kind)} · KPI {row.kpi} ₽",
        priority="normal",
        source="engineering",
        entity_type="engineering_job",
        entity_id=row.card_id,
        entity_url="/tasks?department=engineering",
        idempotency_key=f"eng-done:{row.id}:{row.assignee_id}",
    )


async def linked_deal_id(db: AsyncSession, org_slug: str, row: EngineeringJob) -> str:
    """Сделка, из которой создана заявка: по card_id, затем по engJobId в карточке сделки."""
    direct = crm_lead_id(row.card_id)
    if direct:
        return direct
    from app.desk.models import Lead
    from app.services.engineering_saby import desk_org_id_for_slug

    desk_org_id = await desk_org_id_for_slug(db, org_slug)
    if not desk_org_id:
        return ""
    leads = (await db.execute(select(Lead).where(Lead.org_id == desk_org_id))).scalars().all()
    inn = re.sub(r"\D", "", row.saby_inn or "")
    inn_hit = ""
    inn_count = 0
    for lead in leads:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        linked = {str(fields.get("engJobId") or "")}
        for item in fields.get("engJobs") or []:
            if isinstance(item, dict) and item.get("id"):
                linked.add(str(item.get("id")))
        linked.discard("")
        if row.id in linked:
            return lead.id
        lead_inn = re.sub(r"\D", "", str(fields.get("inn") or ""))
        if inn and len(inn) in (10, 12) and lead_inn == inn:
            inn_count += 1
            inn_hit = lead.id
    return inn_hit if inn_count == 1 else ""


async def _unlink_job_from_deals(db: AsyncSession, org_slug: str, job_id: str) -> None:
    """Снимает ссылку на удалённую заявку со сделок CRM."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.desk.models import Lead
    from app.services.engineering_saby import desk_org_id_for_slug

    desk_org_id = await desk_org_id_for_slug(db, org_slug)
    if not desk_org_id:
        return
    leads = (await db.execute(select(Lead).where(Lead.org_id == desk_org_id))).scalars().all()
    for lead in leads:
        fields = dict(lead.fields) if isinstance(lead.fields, dict) else {}
        jobs = fields.get("engJobs") if isinstance(fields.get("engJobs"), list) else []
        linked = str(fields.get("engJobId") or "") == job_id or any(
            isinstance(item, dict) and str(item.get("id") or "") == job_id for item in jobs
        )
        if not linked:
            continue
        next_jobs = [
            item
            for item in jobs
            if not (isinstance(item, dict) and str(item.get("id") or "") == job_id)
        ]
        fields["engJobs"] = next_jobs
        if str(fields.get("engJobId") or "") == job_id:
            replacement = next(
                (str(item.get("id")) for item in reversed(next_jobs) if isinstance(item, dict) and item.get("id")),
                "",
            )
            if replacement:
                fields["engJobId"] = replacement
            else:
                fields.pop("engJobId", None)
                fields.pop("engTitle", None)
        lead.fields = fields
        flag_modified(lead, "fields")


async def _delete_job(db: AsyncSession, org_id: str, row: EngineeringJob) -> str:
    card_id = row.card_id
    now = datetime.now(UTC)
    links = (
        await db.execute(
            select(FileLink).where(
                FileLink.entity_type == "engineering_job",
                FileLink.entity_id == row.id,
                FileLink.deleted_at.is_(None),
            )
        )
    ).scalars().all()
    for link in links:
        link.deleted_at = now
    await _unlink_job_from_deals(db, org_id, row.id)
    await db.delete(row)
    await db.commit()
    return card_id


def crm_lead_id(card_id: str) -> str:
    """card_id вида crm-<id сделки>-<время>. Время без дефисов, id сделки может их содержать."""
    card = (card_id or "").strip()
    if not card.startswith("crm-"):
        return ""
    rest = card[4:]
    lead_id, sep, _suffix = rest.rpartition("-")
    return (lead_id if sep else rest).strip()


async def _notify_deal_manager_done(db: AsyncSession, org_id: str, row: EngineeringJob) -> None:
    """Менеджер сделки CRM (card_id = crm-<leadId>-<время>), если удалось сопоставить по owner/takenBy."""
    lead_id = crm_lead_id(row.card_id)
    if not lead_id:
        return
    from app.desk.models import Lead
    from app.services.engineering_saby import desk_org_id_for_slug

    desk_org_id = await desk_org_id_for_slug(db, org_id)
    if not desk_org_id:
        return
    lead = await db.get(Lead, lead_id)
    if lead is None or lead.org_id != desk_org_id:
        return
    fields = lead.fields if isinstance(lead.fields, dict) else {}
    owner_raw = str(fields.get("owner") or fields.get("takenBy") or "").strip()
    if not owner_raw:
        return
    needle = owner_raw.lower()
    users = (
        await db.execute(select(User).where(User.org_id == org_id, User.deleted_at.is_(None)))
    ).scalars().all()
    targets = []
    for user in users:
        hay = f"{user.name} {user.first_name} {user.last_name}".lower()
        if needle in hay or hay.strip() == needle:
            targets.append(user)
        elif user.id == owner_raw:
            targets.append(user)
    for user in targets:
        if user.id == row.assignee_id:
            continue
        await notif_svc.create(
            db,
            user_id=user.id,
            org_id=org_id,
            title="Инженер закрыл задачу по вашей сделке",
            body=f"{row.title or KIND_LABEL.get(row.kind, row.kind)} · KPI {row.kpi} ₽",
            priority="normal",
            source="engineering",
            entity_type="engineering_job",
            entity_id=row.card_id,
            entity_url="/tasks?department=engineering",
            idempotency_key=f"eng-mgr-done:{row.id}:{user.id}",
        )


@router.get("/state")
async def state(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    jobs = (await db.execute(select(EngineeringJob).where(EngineeringJob.org_id == org_id))).scalars().all()
    from app.services.engineering_saby import backfill_jobs_client_fields

    if await backfill_jobs_client_fields(db, org_id, list(jobs)):
        await db.commit()
        for row in jobs:
            await db.refresh(row)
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
    can_manage = user.role in {"admin", "integrator", "owner"}
    if can_manage:
        stats_out = list(by_person.values())
    else:
        mine = by_person.get(user.id)
        if mine:
            stats_out = [mine]
        else:
            stats_out = [
                {
                    "name": names.get(user.id) or user.name or "Мои задачи",
                    "active": sum(1 for r in jobs if r.assignee_id == user.id and r.status == "active"),
                    "waiting": sum(1 for r in jobs if r.assignee_id == user.id and r.status == "waiting"),
                    "done": sum(1 for r in jobs if r.assignee_id == user.id and r.status == "done"),
                    "kpi": sum((r.kpi or 0) for r in jobs if r.assignee_id == user.id and r.status == "done"),
                }
            ]
    return {
        "canManage": can_manage,
        "mySkills": sorted(await _skills_of(db, org_id, user.id, accredited_only=True)),
        "fns": {"ok": bool(fns and fns.ok), "detail": fns.detail if fns else "Ещё не проверяли",
                "checkedAt": fns.checked_at.isoformat() if fns and fns.checked_at is not None else None},
        "jobs": [_job_out(row, names) for row in jobs],
        "prompts": prompts,
        "stats": stats_out,
        "skills": [
            {"userId": row.user_id, "skill": row.skill, "accredited": bool(row.accredited)}
            for row in skills
        ],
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
        else:
            if row.skill in body.accreditation:
                row.accredited = bool(body.accreditation[row.skill])
    have = {row.skill for row in current}
    for skill in wanted - have:
        accredited = bool(body.accreditation.get(skill, True))
        db.add(EngineeringSkill(id=str(uuid4()), org_id=org_id, user_id=target.id, skill=skill, accredited=accredited))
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


@router.get("/client-lookup")
async def client_lookup(
    inn: str = Query(..., min_length=10, max_length=20),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Подбор клиента по ИНН: сначала CRM bulk, иначе реестр (DaData/ФНС)."""
    org_id = require_org_slug(user)
    inn_n = re.sub(r"\D", "", inn or "")
    if len(inn_n) not in {10, 12}:
        raise HTTPException(400, "ИНН должен содержать 10 или 12 цифр")
    from app.services.engineering_saby import load_crm_clients_by_inn, resolve_client_profile

    profile = await resolve_client_profile(db, org_id, inn_n)
    on_contract = False
    crm_map = await load_crm_clients_by_inn(db, org_id)
    crm_row = crm_map.get(inn_n) or {}
    if isinstance(crm_row, dict):
        if crm_row.get("onContract") is True:
            on_contract = True
        elif crm_row.get("onContract") is None and str(crm_row.get("supportContract") or "").strip():
            on_contract = True
    crm_dict = crm_row if isinstance(crm_row, dict) else None
    equipment = _crm_equipment(crm_dict)
    branches = _crm_branches(crm_dict)
    if profile.get("client_name") or profile.get("address"):
        return {
            "found": True,
            "source": "crm",
            "inn": inn_n,
            "name": profile.get("client_name") or "",
            "address": profile.get("address") or "",
            "objectName": profile.get("object_name") or "",
            "onContract": on_contract,
            "kindLabel": "Клиент CRM",
            "branches": branches,
            "equipment": equipment,
        }
    from app.desk.services.party_lookup import lookup_party

    party = await lookup_party(inn_n)
    return {
        "found": bool(party.get("found")),
        "source": party.get("source") or "party",
        "inn": inn_n,
        "name": str(party.get("name") or "").strip(),
        "address": str(party.get("address") or "").strip(),
        "objectName": "",
        "onContract": False,
        "kindLabel": str(party.get("kind_label") or ""),
        "error": str(party.get("error") or ""),
        "branches": branches,
        "equipment": equipment,
    }


def _crm_branches(row: dict | None) -> list[dict[str, str]]:
    raw = row.get("branches") if isinstance(row, dict) else None
    if not isinstance(raw, list):
        return []
    out: list[dict[str, str]] = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        address = str(item.get("address") or "").strip()
        phone = str(item.get("phone") or "").strip()
        if not (name or address or phone):
            continue
        bid = str(item.get("id") or "").strip() or str(i)
        out.append({
            "id": bid[:40],
            "name": name[:200],
            "address": address[:300],
            "phone": phone[:40],
        })
    return out[:60]


def _crm_equipment(row: dict | None) -> list[dict[str, str]]:
    raw = row.get("equipment") if isinstance(row, dict) else None
    if not isinstance(raw, list):
        return []
    out: list[dict[str, str]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        model = str(item.get("model") or "").strip()
        serial = str(item.get("serial") or item.get("serialNumber") or "").strip()
        if not (name or model or serial):
            continue
        out.append({
            "id": str(item.get("id") or "")[:40],
            "name": name[:200],
            "model": model[:200],
            "serial": serial[:120],
            "branchId": str(item.get("branchId") or item.get("branch_id") or "").strip()[:40],
        })
    return out[:40]


@router.post("/jobs")
async def open_job(body: JobIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    kind = _kind(body.kind)
    priority = _priority(body.priority or "normal")
    card_id = (body.card_id or f"eng-{uuid4()}").strip()[:64]
    existing = (
        await db.execute(select(EngineeringJob).where(EngineeringJob.org_id == org_id, EngineeringJob.card_id == card_id))
    ).scalar_one_or_none()
    if existing:
        names = await _names(db, {existing.assignee_id} if existing.assignee_id else set())
        return _job_out(existing, names)
    parent_id = None
    if body.parent_job_id:
        parent = await _own_job(db, org_id, body.parent_job_id)
        parent_id = parent.id
    assignee_id = (body.assignee_id or "").strip() or None
    if assignee_id:
        assignee = (
            await db.execute(select(User).where(User.id == assignee_id, User.org_id == org_id, User.deleted_at.is_(None)))
        ).scalar_one_or_none()
        if assignee is None:
            raise HTTPException(400, "Инженер не найден")
    fns = (await db.execute(select(EngineeringFns).where(EngineeringFns.org_id == org_id))).scalar_one_or_none()
    fns_down = bool(fns and not fns.ok and kind in {"registration", "reregistration"})
    checklist = checklist_from_texts(await match_checklist(db, org_id, kind, body.client_in_office))
    skip_invoice = bool(body.skip_invoice)
    client_inn = re.sub(r"\D", "", body.client_inn or "")[:12]
    row = EngineeringJob(
        id=str(uuid4()),
        org_id=org_id,
        card_id=card_id,
        title=body.title.strip()[:300],
        kind=kind,
        client_in_office=body.client_in_office,
        status="waiting" if fns_down else "pool",
        amount=max(0, body.amount),
        checklist=checklist,
        waiting_comment="ФНС не отвечает" if fns_down else "",
        waiting_since=datetime.now(UTC) if fns_down else None,
        priority=priority,
        object_name=(body.object_name or "").strip()[:300],
        address=(body.address or "").strip()[:500],
        client_name=(body.client_name or "").strip()[:300],
        description=(body.description or "").strip()[:4000],
        saby_inn=client_inn,
        skip_invoice=skip_invoice,
        delivery_note="На договоре — без счёта" if skip_invoice else "",
        parent_job_id=parent_id,
    )
    if body.starts_at and not fns_down:
        await _schedule(db, org_id, row, body.starts_at, assignee_id)
    elif assignee_id and not fns_down:
        row.assignee_id = assignee_id
        row.status = "active"
    db.add(row)
    await db.commit()
    await db.refresh(row)
    names = await _names(db, {row.assignee_id} if row.assignee_id else set())
    return _job_out(row, names)


@router.get("/jobs/{job_id}")
async def get_job(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    from app.services.engineering_saby import backfill_jobs_client_fields

    if await backfill_jobs_client_fields(db, org_id, [row]):
        await db.commit()
        await db.refresh(row)
    names = await _names(db, {row.assignee_id} if row.assignee_id else set())
    comments_count = await db.scalar(
        select(func.count()).select_from(EngineeringComment).where(EngineeringComment.job_id == row.id)
    )
    children_count = await db.scalar(
        select(func.count()).select_from(EngineeringJob).where(EngineeringJob.parent_job_id == row.id)
    )
    spec_count = await db.scalar(
        select(func.count()).select_from(EngineeringSpecLine).where(EngineeringSpecLine.job_id == row.id)
    )
    channels = await list_client_channels(db, row)
    return _job_out(
        row,
        names,
        extras={
            "commentsCount": int(comments_count or 0),
            "childrenCount": int(children_count or 0),
            "specCount": int(spec_count or 0),
            "channels": channels,
            "dealLeadId": await linked_deal_id(db, org_id, row),
        },
    )


@router.delete("/jobs/by-card/{card_id}")
async def delete_job_by_card(
    card_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = require_org_slug(user)
    _manage(user)
    row = (
        await db.execute(
            select(EngineeringJob).where(EngineeringJob.org_id == org_id, EngineeringJob.card_id == card_id)
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(404, "Задача не найдена")
    deleted_card = await _delete_job(db, org_id, row)
    return {"ok": True, "cardId": deleted_card}


@router.delete("/jobs/{job_id}")
async def delete_job(
    job_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = require_org_slug(user)
    _manage(user)
    row = await _own_job(db, org_id, job_id)
    deleted_card = await _delete_job(db, org_id, row)
    return {"ok": True, "cardId": deleted_card}


@router.patch("/jobs/{job_id}")
async def patch_job(job_id: str, body: JobPatchIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.status == "done":
        raise HTTPException(400, "Закрытую заявку менять нельзя")
    if body.title is not None:
        row.title = body.title.strip()[:300]
    if body.priority is not None:
        row.priority = _priority(body.priority)
    if body.object_name is not None:
        row.object_name = body.object_name.strip()[:300]
    if body.address is not None:
        row.address = body.address.strip()[:500]
    if body.client_name is not None:
        row.client_name = body.client_name.strip()[:300]
    if body.description is not None:
        row.description = body.description.strip()[:4000]
    if body.skip_invoice is not None:
        row.skip_invoice = bool(body.skip_invoice)
        if row.skip_invoice and not (row.delivery_note or "").strip():
            row.delivery_note = "На договоре — без счёта"
    if body.amount is not None:
        row.amount = max(0.0, float(body.amount or 0))
    if body.kind is not None:
        row.kind = _kind(body.kind)
    if body.client_in_office is not None:
        row.client_in_office = bool(body.client_in_office)
    await db.commit()
    names = await _names(db, {row.assignee_id} if row.assignee_id else set())
    return _job_out(row, names)


@router.patch("/jobs/{job_id}/checklist")
async def patch_checklist(
    job_id: str,
    body: ChecklistPatchIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.status == "done":
        raise HTTPException(400, "Чек-лист закрытой заявки менять нельзя")
    items = normalize_checklist(row.checklist)
    action = (body.action or "").strip().lower()
    if action == "add":
        text = (body.text or "").strip()
        if not text:
            raise HTTPException(400, "Текст пункта обязателен")
        items.append({"id": str(uuid4()), "text": text[:500], "done": False})
    elif action in {"from_template", "apply_template"}:
        texts: list[str] = []
        checklist_id = (body.checklist_id or body.item_id or "").strip()
        if checklist_id:
            tpl = await db.get(EngineeringChecklist, checklist_id)
            if tpl is None or tpl.org_id != org_id:
                raise HTTPException(404, "Шаблон чек-листа не найден")
            texts = [str(item).strip() for item in (tpl.items or []) if str(item).strip()]
        else:
            texts = await match_checklist(db, org_id, row.kind, row.client_in_office)
        if not texts:
            raise HTTPException(400, "Для этого вида работ шаблон пуст или не создан")
        existing = {str(item.get("text") or "").lower() for item in items}
        for text in texts:
            key = text.lower()
            if key in existing:
                continue
            items.append({"id": str(uuid4()), "text": text[:500], "done": False})
            existing.add(key)
    elif action == "remove":
        if not body.item_id:
            raise HTTPException(400, "Укажите пункт")
        items = [item for item in items if item.get("id") != body.item_id]
    elif action == "toggle":
        if not body.item_id:
            raise HTTPException(400, "Укажите пункт")
        found = False
        for item in items:
            if item.get("id") != body.item_id:
                continue
            found = True
            done = bool(body.done) if body.done is not None else not bool(item.get("done"))
            item["done"] = done
            if done:
                item["doneAt"] = datetime.now(UTC).isoformat()
                item["doneBy"] = user.id
            else:
                item.pop("doneAt", None)
                item.pop("doneBy", None)
            break
        if not found:
            raise HTTPException(404, "Пункт не найден")
    else:
        raise HTTPException(400, "Неизвестное действие чек-листа")
    row.checklist = items
    await db.commit()
    names = await _names(db, {row.assignee_id} if row.assignee_id else set())
    return _job_out(row, names)


@router.get("/jobs/{job_id}/comments")
async def list_comments(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    rows = (
        await db.execute(
            select(EngineeringComment)
            .where(EngineeringComment.job_id == row.id)
            .order_by(EngineeringComment.created_at.asc())
        )
    ).scalars().all()
    names = await _names(db, {item.user_id for item in rows})
    return {"comments": [_comment_out(item, names) for item in rows]}


@router.post("/jobs/{job_id}/comments")
async def add_comment(job_id: str, body: BodyIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    text = body.body.strip()
    if not text:
        raise HTTPException(400, "Пустой комментарий")
    comment = EngineeringComment(
        id=str(uuid4()),
        org_id=org_id,
        job_id=row.id,
        user_id=user.id,
        body=text[:4000],
    )
    db.add(comment)
    await db.commit()
    await db.refresh(comment)
    return _comment_out(comment, {user.id: user.name})


@router.get("/jobs/{job_id}/children")
async def list_children(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    kids = (
        await db.execute(
            select(EngineeringJob)
            .where(EngineeringJob.org_id == org_id, EngineeringJob.parent_job_id == row.id)
            .order_by(EngineeringJob.created_at.desc())
        )
    ).scalars().all()
    names = await _names(db, {item.assignee_id for item in kids if item.assignee_id})
    return {"children": [_job_out(item, names) for item in kids]}


@router.post("/jobs/{job_id}/children")
async def create_child(job_id: str, body: JobIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    parent = await _own_job(db, org_id, job_id)
    payload = body.model_copy(
        update={
            "parent_job_id": parent.id,
            "card_id": body.card_id or f"eng-{uuid4()}",
            "client_name": body.client_name or parent.client_name,
            "object_name": body.object_name or parent.object_name,
            "address": body.address or parent.address,
            "skip_invoice": bool(body.skip_invoice) or bool(getattr(parent, "skip_invoice", False)),
        }
    )
    return await open_job(payload, user, db)


@router.get("/jobs/{job_id}/spec")
async def list_spec(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    rows = (
        await db.execute(
            select(EngineeringSpecLine)
            .where(EngineeringSpecLine.job_id == row.id)
            .order_by(EngineeringSpecLine.created_at.asc())
        )
    ).scalars().all()
    return {"lines": [_spec_out(item) for item in rows]}


@router.post("/jobs/{job_id}/spec")
async def add_spec(job_id: str, body: SpecIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Укажите наименование")
    line = EngineeringSpecLine(
        id=str(uuid4()),
        org_id=org_id,
        job_id=row.id,
        name=name[:300],
        unit=(body.unit or "шт").strip()[:40] or "шт",
        qty=max(0.0, float(body.qty or 0)),
        note=(body.note or "").strip()[:500],
    )
    db.add(line)
    await db.commit()
    await db.refresh(line)
    return _spec_out(line)


@router.delete("/jobs/{job_id}/spec/{line_id}")
async def remove_spec(job_id: str, line_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    line = await db.get(EngineeringSpecLine, line_id)
    if line is None or line.org_id != org_id or line.job_id != row.id:
        raise HTTPException(404, "Строка не найдена")
    await db.delete(line)
    await db.commit()
    return {"ok": True}


@router.get("/jobs/{job_id}/channels")
async def job_channels(job_id: str, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    channels = await list_client_channels(db, row)
    return {"channels": channels, "deliveryNote": row.delivery_note or ""}


@router.post("/jobs/{job_id}/notify-checklist")
async def send_checklist(
    job_id: str,
    body: NotifyIn | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    payload = body or NotifyIn()
    result = await notify_checklist(db, row, conversation_id=payload.conversation_id)
    await db.commit()
    return {"ok": bool(result.get("ok")), "deliveryNote": row.delivery_note or "", "result": result}


@router.post("/jobs/{job_id}/notify-done")
async def send_done_message(
    job_id: str,
    body: NotifyIn | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.status != "done":
        raise HTTPException(400, "Сначала закройте задачу")
    payload = body or NotifyIn()
    result = await notify_done(db, row, conversation_id=payload.conversation_id)
    await db.commit()
    return {"ok": bool(result.get("ok")), "deliveryNote": row.delivery_note or "", "result": result}


@router.patch("/jobs/{job_id}/amount")
async def set_amount(job_id: str, body: AmountIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    if row.status == "done":
        raise HTTPException(400, "Сумму закрытой задачи менять нельзя")
    row.amount = max(0.0, float(body.amount or 0))
    await db.commit()
    return {"amount": row.amount}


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
    skills = await _skills_of(db, org_id, user.id, accredited_only=True)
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
        uid, _ = await pick_least_busy(db, org_id, row.kind, body.starts_at)
        if not uid:
            raise HTTPException(400, "Нет аккредитованного инженера с навыком по этому виду работ")
        row.assignee_id = uid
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
    await _notify_leaders(
        db,
        org_id,
        "Инженеру нужно больше времени",
        f"{row.title or KIND_LABEL.get(row.kind, row.kind)}: {reason[:400]}",
        row.card_id,
        kind="more-time",
    )
    await db.commit()
    return {
        "ok": True,
        "cardId": row.card_id,
        "startsAt": row.starts_at.isoformat() if row.starts_at else None,
        "endsAt": row.ends_at.isoformat() if row.ends_at else None,
    }


@router.post("/jobs/{job_id}/done")
async def finish_job(job_id: str, body: DoneIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> dict:
    org_id = require_org_slug(user)
    row = await _own_job(db, org_id, job_id)
    checklist = normalize_checklist(row.checklist)
    open_items = [str(item.get("text") or "").strip() for item in checklist if not item.get("done")]
    open_items = [text for text in open_items if text]
    if open_items:
        preview = "; ".join(open_items[:5])
        more = f" и ещё {len(open_items) - 5}" if len(open_items) > 5 else ""
        raise HTTPException(400, f"Нельзя закрыть: не отмечены пункты чек-листа — {preview}{more}")
    comment = body.comment.strip()
    if not comment:
        raise HTTPException(400, "Напишите, что было сделано")
    recommendations = body.recommendations.strip()
    row.completion_comment = comment[:4000]
    if body.use_ai and not recommendations:
        recommendations = await _draft_recommendations(row)
    row.recommendations = (recommendations or "")[:4000]
    if (not row.amount or row.amount <= 0) and row.saby_id and row.saby_inn:
        refreshed = await lookup_saby_sum(db, org_id, row.saby_inn, row.saby_id)
        if refreshed:
            row.amount = refreshed
    row.status = "done"
    row.kpi = round((row.amount or 0) * 0.1, 2)
    await _notify_assignee_done(db, org_id, row)
    await _notify_deal_manager_done(db, org_id, row)
    await _notify_leaders(
        db,
        org_id,
        "Инженерная задача закрыта",
        f"{row.title or KIND_LABEL.get(row.kind, row.kind)} · KPI {row.kpi} ₽",
        row.card_id,
        kind="done",
    )
    await db.commit()
    return {"kpi": row.kpi, "recommendations": row.recommendations, "deliveryNote": row.delivery_note or ""}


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
    from app.services.engineering_desk import checklist_texts

    points = "; ".join(checklist_texts(row.checklist)[:12])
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
