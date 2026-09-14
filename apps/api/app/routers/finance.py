"""Finance dashboard API — Beget / Reg.ru / Cursor spend."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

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


@router.post("/refresh")
async def finance_refresh(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    results = await finance_svc.refresh_providers(db)
    ok = all(bool(r.get("ok")) for r in results.values())
    await audit_svc.record(
        db,
        action="refresh",
        actor=user,
        entity_type="integration",
        entity_id="finance",
        meta={"ok": ok, "providers": results},
    )
    await db.commit()
    overview = await finance_svc.build_overview(db, org_id=user.org_id or "wcb")
    return {"ok": ok, "providers": results, "overview": overview}


@router.put("/cursor")
async def finance_cursor(
    body: CursorSpendIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cursor = await finance_svc.put_cursor_spend(
        db,
        month_rub=body.month_rub,
        note=body.note,
        org_id=user.org_id or "wcb",
        actor_id=user.id,
    )
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="org_setting",
        entity_id=finance_svc.CURSOR_KEY,
        meta={"month_rub": cursor["month_rub"]},
    )
    await db.commit()
    return cursor
