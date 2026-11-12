"""Server state module: signed intake from the server, admin-only reading (org wcb)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import assert_wcb_org, require_roles
from app.models import User
from app.services import infra_monitoring as svc

router = APIRouter(prefix="/infra", tags=["infra"])


async def require_infra_viewer(current: User = Depends(require_roles("admin"))) -> User:
    """Same rule as the audit journal: platform admin of organization wcb."""
    assert_wcb_org(current)
    return current


class InfraEventOut(BaseModel):
    id: str
    host: str
    level: Literal["info", "warn", "crit", "ok"]
    key: str
    title: str
    text: str
    host_label: str | None = None
    hint: str | None = None
    event_ts: datetime
    received_at: datetime | None = None

    model_config = {"from_attributes": True}


class InfraEventsOut(BaseModel):
    total: int
    items: list[InfraEventOut]


@router.post("/events")
async def post_event(request: Request, db: AsyncSession = Depends(get_db)):
    return await svc.receive_event(request, db)


@router.post("/report")
async def post_report(request: Request, db: AsyncSession = Depends(get_db)):
    return await svc.receive_report(request, db)


@router.get("/status")
async def get_status(_: User = Depends(require_infra_viewer), db: AsyncSession = Depends(get_db)):
    return await svc.current_status(db)


@router.get("/events", response_model=InfraEventsOut)
async def get_events(
    level: str | None = Query(None, description="info|warn|crit|ok, comma separated"),
    key: str | None = Query(None, max_length=120, description="key prefix"),
    host: str | None = Query(None, max_length=100),
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0, le=100_000),
    _: User = Depends(require_infra_viewer),
    db: AsyncSession = Depends(get_db),
):
    levels = [x for x in (level or "").split(",") if x in ("info", "warn", "crit", "ok")]
    return await svc.list_events(
        db, levels=levels or None, key=key, host=host, since=since, until=until, limit=limit, offset=offset
    )
