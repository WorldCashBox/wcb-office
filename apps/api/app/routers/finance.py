"""Finance dashboard API — Beget / Reg.ru / Cursor plan+payments + monthly day logs."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import require_roles, assert_wcb_org
from app.models import User
from app.services import audit as audit_svc
from app.services import finance as finance_svc

router = APIRouter(prefix="/finance", tags=["finance"])


class CursorPlanIn(BaseModel):
    plan_month_rub: float | None = Field(default=None, ge=0)
    month_rub: float | None = Field(default=None, ge=0)  # legacy alias
    note: str = ""

    def resolved_plan(self) -> float:
        if self.plan_month_rub is not None:
            return float(self.plan_month_rub)
        if self.month_rub is not None:
            return float(self.month_rub)
        return 0.0


class CursorPaymentIn(BaseModel):
    paid_at: date
    amount_rub: float = Field(..., ge=0)
    period_from: date | None = None
    period_to: date | None = None
    note: str = ""


class CursorPaymentUpdateIn(BaseModel):
    paid_at: date | None = None
    amount_rub: float | None = Field(default=None, ge=0)
    period_from: date | None = None
    period_to: date | None = None
    note: str | None = None
    clear_period: bool = False


@router.get("/overview")
async def finance_overview(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await finance_svc.build_overview(db, org_id=assert_wcb_org(user))


@router.get("/months")
async def finance_months(
    limit: int = Query(24, ge=1, le=120),
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    months = await finance_svc.list_months(db, org_id=assert_wcb_org(user), limit=limit)
    return {"months": months}


@router.post("/day-log")
async def finance_day_log(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    day = await finance_svc.record_day_log(
        db,
        org_id=assert_wcb_org(user),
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
        org_id=assert_wcb_org(user),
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
    overview = await finance_svc.build_overview(db, org_id=assert_wcb_org(user))
    months = await finance_svc.list_months(db, org_id=assert_wcb_org(user), limit=24)
    return {"ok": ok, "providers": results, "overview": overview, "months": months, "day": day}


@router.put("/cursor/plan")
async def finance_cursor_plan(
    body: CursorPlanIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    org_id = assert_wcb_org(user)
    plan = await finance_svc.put_cursor_plan(
        db,
        plan_month_rub=body.resolved_plan(),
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
        entity_id=finance_svc.CURSOR_PLAN_KEY,
        meta={"plan_month_rub": plan["plan_month_rub"], "day": day.get("day")},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=org_id)
    return {"plan": plan, "cursor": overview["cursor"], "totals": overview["totals"], "day": day}


@router.post("/cursor/payments")
async def finance_cursor_payment_create(
    body: CursorPaymentIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    org_id = assert_wcb_org(user)
    try:
        payment = await finance_svc.create_cursor_payment(
            db,
            org_id=org_id,
            paid_at=body.paid_at,
            amount_rub=body.amount_rub,
            period_from=body.period_from,
            period_to=body.period_to,
            note=body.note,
            actor_id=user.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    day = await finance_svc.record_day_log(db, org_id=org_id, source="refresh", refresh=False)
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="finance_cursor_payment",
        entity_id=payment["id"],
        meta={"amount_rub": payment["amount_rub"], "paid_at": payment["paid_at"]},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=org_id)
    months = await finance_svc.list_months(db, org_id=org_id, limit=24)
    return {
        "payment": payment,
        "cursor": overview["cursor"],
        "totals": overview["totals"],
        "months": months,
        "day": day,
    }


@router.put("/cursor/payments/{payment_id}")
async def finance_cursor_payment_update(
    payment_id: str,
    body: CursorPaymentUpdateIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    org_id = assert_wcb_org(user)
    try:
        payment = await finance_svc.update_cursor_payment(
            db,
            payment_id,
            org_id=org_id,
            paid_at=body.paid_at,
            amount_rub=body.amount_rub,
            period_from=body.period_from,
            period_to=body.period_to,
            note=body.note,
            clear_period=body.clear_period,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Payment not found") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    day = await finance_svc.record_day_log(db, org_id=org_id, source="refresh", refresh=False)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="finance_cursor_payment",
        entity_id=payment_id,
        meta={"amount_rub": payment["amount_rub"]},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=org_id)
    months = await finance_svc.list_months(db, org_id=org_id, limit=24)
    return {
        "payment": payment,
        "cursor": overview["cursor"],
        "totals": overview["totals"],
        "months": months,
        "day": day,
    }


@router.delete("/cursor/payments/{payment_id}")
async def finance_cursor_payment_delete(
    payment_id: str,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    org_id = assert_wcb_org(user)
    ok = await finance_svc.delete_cursor_payment(db, payment_id, org_id=org_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Payment not found")
    day = await finance_svc.record_day_log(db, org_id=org_id, source="refresh", refresh=False)
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="finance_cursor_payment",
        entity_id=payment_id,
        meta={},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=org_id)
    months = await finance_svc.list_months(db, org_id=org_id, limit=24)
    return {
        "ok": True,
        "cursor": overview["cursor"],
        "totals": overview["totals"],
        "months": months,
        "day": day,
    }


@router.put("/cursor")
async def finance_cursor_legacy(
    body: CursorPlanIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Back-compat: body with plan_month_rub (or old clients should migrate)."""
    return await finance_cursor_plan(body, user, db)
