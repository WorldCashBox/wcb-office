"""Capability catalog CRUD."""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Capability

VALID_KINDS = frozenset({"module", "feature", "limit"})


async def list_capabilities(db: AsyncSession, *, kind: str | None = None) -> list[Capability]:
    stmt = select(Capability).order_by(Capability.kind, Capability.key)
    if kind:
        if kind not in VALID_KINDS:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid kind")
        stmt = stmt.where(Capability.kind == kind)
    return list((await db.execute(stmt)).scalars().all())


async def create_capability(
    db: AsyncSession,
    *,
    key: str,
    kind: str,
    title: str = "",
    description: str = "",
    meta: dict | None = None,
) -> Capability:
    key = (key or "").strip()
    if not key:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="key required")
    if kind not in VALID_KINDS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid kind")
    existing = await db.get(Capability, key)
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Capability exists")
    cap = Capability(
        key=key,
        kind=kind,
        title=(title or key).strip(),
        description=(description or "").strip(),
        meta=meta or {},
    )
    db.add(cap)
    await db.flush()
    return cap


async def patch_capability(
    db: AsyncSession,
    key: str,
    *,
    title: str | None = None,
    description: str | None = None,
    meta: dict | None = None,
) -> Capability:
    cap = await db.get(Capability, key)
    if cap is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Capability not found")
    if title is not None:
        cap.title = title.strip()
    if description is not None:
        cap.description = description.strip()
    if meta is not None:
        cap.meta = meta
    await db.flush()
    return cap
