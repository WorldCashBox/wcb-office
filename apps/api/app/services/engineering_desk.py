"""Расписание и проверка ФНС для инженерного отдела.

Не читает и не пишет карточки отдела разработки.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import EngineeringChecklist, EngineeringJob, EngineeringSkill

KINDS = ("diagnostics", "repair", "registration", "reregistration")
PRIORITIES = ("low", "normal", "high")
FNS_URL = "https://www.nalog.gov.ru/"
FNS_SLOW_SEC = 6.0


def normalize_checklist(raw: Any) -> list[dict[str, Any]]:
    """Строки старых задач → объекты {id,text,done,...}."""
    out: list[dict[str, Any]] = []
    for item in raw or []:
        if isinstance(item, str):
            text = item.strip()
            if not text:
                continue
            out.append({"id": str(uuid4()), "text": text, "done": False})
            continue
        if not isinstance(item, dict):
            continue
        text = str(item.get("text") or "").strip()
        if not text:
            continue
        row = {
            "id": str(item.get("id") or uuid4()),
            "text": text[:500],
            "done": bool(item.get("done")),
        }
        if item.get("doneAt"):
            row["doneAt"] = str(item.get("doneAt"))
        if item.get("doneBy"):
            row["doneBy"] = str(item.get("doneBy"))
        out.append(row)
    return out


def checklist_texts(raw: Any) -> list[str]:
    return [str(item["text"]) for item in normalize_checklist(raw) if item.get("text")]


def checklist_from_texts(texts: list[str]) -> list[dict[str, Any]]:
    return [{"id": str(uuid4()), "text": text.strip()[:500], "done": False} for text in texts if text.strip()]


def duration_minutes(kind: str, client_in_office: bool) -> int:
    if kind == "diagnostics" and client_in_office:
        return 15
    return 60


def _ceil_half_hour(moment: datetime) -> datetime:
    moment = moment.astimezone(UTC).replace(second=0, microsecond=0)
    add = (30 - moment.minute % 30) % 30
    return moment + timedelta(minutes=add)


def place_start(busy_starts: list[datetime], requested: datetime | None) -> datetime:
    """Если старт совпал с уже стоящей задачей, сдвинуть на 30 минут."""
    start = _ceil_half_hour(requested or datetime.now(UTC))
    taken = {_ceil_half_hour(item) for item in busy_starts}
    while start in taken:
        start += timedelta(minutes=30)
    return start


async def match_checklist(db: AsyncSession, org_id: str, kind: str, client_in_office: bool) -> list[str]:
    rows = (
        await db.execute(select(EngineeringChecklist).where(EngineeringChecklist.org_id == org_id, EngineeringChecklist.kind == kind))
    ).scalars().all()
    exact = [row for row in rows if row.client_in_office is client_in_office]
    picked = exact[0] if exact else next((row for row in rows if row.client_in_office is None), None)
    if picked is None:
        return []
    return [str(item).strip() for item in (picked.items or []) if str(item).strip()]


async def accredited_user_ids(db: AsyncSession, org_id: str, kind: str) -> list[str]:
    rows = (
        await db.execute(
            select(EngineeringSkill.user_id).where(
                EngineeringSkill.org_id == org_id,
                EngineeringSkill.skill == kind,
                EngineeringSkill.accredited.is_(True),
            )
        )
    ).scalars().all()
    return list(dict.fromkeys(rows))


async def pick_least_busy(
    db: AsyncSession,
    org_id: str,
    kind: str,
    requested: datetime | None,
) -> tuple[str | None, datetime | None]:
    """Среди аккредитованных инженеров с навыком — минимум активных задач, затем ближайший слот."""
    candidates = await accredited_user_ids(db, org_id, kind)
    if not candidates:
        return None, None
    best_uid: str | None = None
    best_start: datetime | None = None
    best_score: tuple[int, datetime] | None = None
    for uid in candidates:
        others = (
            await db.execute(
                select(EngineeringJob).where(
                    EngineeringJob.org_id == org_id,
                    EngineeringJob.assignee_id == uid,
                    EngineeringJob.starts_at.is_not(None),
                    EngineeringJob.status.in_(("active", "waiting")),
                )
            )
        ).scalars().all()
        busy = [item.starts_at for item in others if item.starts_at]
        active_count = (
            await db.execute(
                select(func.count()).select_from(EngineeringJob).where(
                    EngineeringJob.org_id == org_id,
                    EngineeringJob.assignee_id == uid,
                    EngineeringJob.status.in_(("active", "waiting")),
                )
            )
        ).scalar_one()
        start = place_start(busy, requested)
        score = (int(active_count or 0), start)
        if best_score is None or score < best_score:
            best_score = score
            best_uid = uid
            best_start = start
    return best_uid, best_start


async def probe_fns() -> tuple[bool, str]:
    started = datetime.now(UTC)
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
            response = await client.get(FNS_URL)
        elapsed = (datetime.now(UTC) - started).total_seconds()
    except httpx.HTTPError:
        return False, "Сайт ФНС не открылся"
    if response.status_code >= 500 or elapsed >= FNS_SLOW_SEC:
        return False, "Сайт ФНС долго грузится или обрывается"
    if response.status_code >= 400:
        return False, "Сайт ФНС ответил ошибкой"
    return True, "Сайт ФНС открывается"
