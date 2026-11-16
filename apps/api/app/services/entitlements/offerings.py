"""Offerings templates CRUD + default signup."""

from __future__ import annotations

from uuid import uuid4

from fastapi import HTTPException, status as http_status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Capability, Offering, OfferingItem

VALID_STATUS = frozenset({"active", "archived"})


async def list_offerings(db: AsyncSession, *, include_archived: bool = False) -> list[Offering]:
    stmt = select(Offering).order_by(Offering.name)
    if not include_archived:
        stmt = stmt.where(Offering.status == "active")
    return list((await db.execute(stmt)).scalars().all())


async def get_offering(db: AsyncSession, offering_id: str) -> Offering:
    offering = await db.get(Offering, offering_id)
    if offering is None:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Offering not found")
    return offering


async def offering_items(db: AsyncSession, offering_id: str) -> list[OfferingItem]:
    rows = (
        await db.execute(
            select(OfferingItem)
            .where(OfferingItem.offering_id == offering_id)
            .order_by(OfferingItem.capability_key)
        )
    ).scalars().all()
    return list(rows)


async def _replace_items(
    db: AsyncSession,
    offering_id: str,
    items: list[dict],
) -> None:
    existing = (
        await db.execute(select(OfferingItem).where(OfferingItem.offering_id == offering_id))
    ).scalars().all()
    for row in existing:
        await db.delete(row)
    await db.flush()
    for item in items:
        key = str(item.get("capability_key") or "").strip()
        if not key:
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail="capability_key required",
            )
        cap = await db.get(Capability, key)
        if cap is None:
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown capability: {key}",
            )
        value = item.get("value_json")
        if not isinstance(value, dict):
            value = {"enabled": True}
        db.add(
            OfferingItem(
                id=str(uuid4()),
                offering_id=offering_id,
                capability_key=key,
                value_json=value,
            )
        )
    await db.flush()


async def create_offering(
    db: AsyncSession,
    *,
    name: str,
    description: str = "",
    status: str = "active",
    items: list[dict] | None = None,
    is_default_signup: bool = False,
) -> Offering:
    name = (name or "").strip()
    if not name:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="name required")
    if status not in VALID_STATUS:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="Invalid status")
    if is_default_signup and status != "active":
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail="Default signup offering must be active",
        )
    if is_default_signup:
        await db.execute(
            update(Offering)
            .where(Offering.is_default_signup.is_(True))
            .values(is_default_signup=False)
        )
    offering = Offering(
        id=str(uuid4()),
        name=name,
        status=status,
        description=(description or "").strip(),
        is_default_signup=is_default_signup,
    )
    db.add(offering)
    await db.flush()
    if items is not None:
        await _replace_items(db, offering.id, items)
    await db.refresh(offering)
    return offering


async def patch_offering(
    db: AsyncSession,
    offering_id: str,
    *,
    name: str | None = None,
    description: str | None = None,
    status: str | None = None,
    items: list[dict] | None = None,
) -> Offering:
    offering = (await db.execute(select(Offering).where(
        Offering.id == offering_id
    ).with_for_update())).scalar_one_or_none()
    if offering is None:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Offering not found")
    if name is not None:
        name = name.strip()
        if not name:
            raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="name required")
        offering.name = name
    if description is not None:
        offering.description = description.strip()
    if status is not None:
        if status not in VALID_STATUS:
            raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="Invalid status")
        if offering.is_default_signup and status != "active":
            raise HTTPException(
                status_code=http_status.HTTP_400_BAD_REQUEST,
                detail="Cannot archive default signup offering; set another default first",
            )
        offering.status = status
    if items is not None:
        await _replace_items(db, offering.id, items)
    await db.flush()
    if items is not None:
        from app.services.entitlements.materialize import refresh_offering_subscribers
        await refresh_offering_subscribers(db, offering)
    return offering


async def set_default_signup(db: AsyncSession, offering_id: str) -> Offering:
    offering = await get_offering(db, offering_id)
    if offering.status != "active":
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail="Default signup offering must be active",
        )
    await db.execute(
        update(Offering)
        .where(Offering.is_default_signup.is_(True), Offering.id != offering_id)
        .values(is_default_signup=False)
    )
    offering.is_default_signup = True
    await db.flush()
    await db.refresh(offering)
    return offering
