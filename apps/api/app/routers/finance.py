"""Finance dashboard API — Beget / Reg.ru / Cursor spend + monthly day logs."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import require_roles
from app.models import User
from app.services import audit as audit_svc
from app.services import finance as finance_svc

router = APIRouter(prefix="/finance", tags=["finance"])


class CursorSpendIn(BaseModel):
    month_rub: float = Field(..., ge=0)
    note: str = ""


@router.get("/overview")
async def finance_overview(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await finance_svc.build_overview(db, org_id=user.org_id or "wcb")


@router.get("/months")
async def finance_months(
    limit: int = Query(24, ge=1, le=120),
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    months = await finance_svc.list_months(db, org_id=user.org_id or "wcb", limit=limit)
    return {"months": months}


@router.post("/day-log")
async def finance_day_log(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    day = await finance_svc.record_day_log(
        db,
        org_id=user.org_id or "wcb",
        source="manual",
        refresh=True,
    )
    await audit_svc.record(
        db,
        action="refresh",
        actor=user,
        entity_type="finance_day_log",
        entity_id=day.get("day"),
        meta={"source": "manual"},
    )
    await db.commit()
    return day


@router.post("/cron/day-log")
async def finance_cron_day_log(
    db: AsyncSession = Depends(get_db),
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
) -> dict[str, Any]:
    expected = (settings.finance_cron_secret or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="FINANCE_CRON_SECRET is not configured")
    if not x_cron_secret or x_cron_secret != expected:
        raise HTTPException(status_code=401, detail="Invalid cron secret")

    day = await finance_svc.record_day_log(db, org_id="wcb", source="cron", refresh=True)
    await audit_svc.record(
        db,
        action="refresh",
        actor=None,
        org_id="wcb",
        entity_type="finance_day_log",
        entity_id=day.get("day"),
        meta={"source": "cron", "providers": day.get("providers")},
    )
    await db.commit()
    return {"ok": True, "day": day}


@router.post("/refresh")
async def finance_refresh(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    results = await finance_svc.refresh_providers(db)
    ok = all(bool(r.get("ok")) for r in results.values())
    day = await finance_svc.record_day_log(
        db,
        org_id=user.org_id or "wcb",
        source="refresh",
        refresh=False,
    )
    await audit_svc.record(
        db,
        action="refresh",
        actor=user,
        entity_type="integration",
        entity_id="finance",
        meta={"ok": ok, "providers": results, "day": day.get("day")},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=user.org_id or "wcb")
    months = await finance_svc.list_months(db, org_id=user.org_id or "wcb", limit=24)
    return {"ok": ok, "providers": results, "overview": overview, "months": months, "day": day}


@router.put("/cursor")
async def finance_cursor(
    body: CursorSpendIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    org_id = user.org_id or "wcb"
    cursor = await finance_svc.put_cursor_spend(
        db,
        month_rub=body.month_rub,
        note=body.note,
        org_id=org_id,
        actor_id=user.id,
    )
    day = await finance_svc.record_day_log(db, org_id=org_id, source="refresh", refresh=False)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="org_setting",
        entity_id=finance_svc.CURSOR_KEY,
        meta={"month_rub": cursor["month_rub"], "day": day.get("day")},
    )
    await db.commit()
    return {"cursor": cursor, "day": day}
