"""Async rate-limit helpers for routers."""

from __future__ import annotations

from fastapi import HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.rate_limit import allow as rate_allow
from app.services import audit as audit_svc


async def enforce_rate_limit(
    db: AsyncSession,
    key: str,
    *,
    limit: int,
    window_sec: float,
    request: Request | None = None,
    detail: str = "Too many requests",
) -> None:
    ok = await rate_allow(db, key, limit=limit, window_sec=window_sec)
    if ok:
        return
    prefix = key.split(":", 1)[0] if ":" in key else key.split("@", 1)[0]
    await audit_svc.record(
        db,
        action="auth.rate_limited",
        meta={"bucket": prefix},
        ip=audit_svc.client_ip(request) if request else None,
        request=request,
    )
    await db.commit()
    raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=detail)
