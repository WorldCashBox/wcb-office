"""Client entitlement readout for active org."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Capability,
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    User,
)
from app.tenant import _entitlement_enabled
from app.tenant_gates import modules_for_org


def _effective_rows(
    rows: list[tuple[OrganizationEntitlement, Capability]],
    *,
    now: datetime,
) -> list[dict[str, Any]]:
    """Override wins over offering/promotion for the same capability_key."""
    by_key: dict[str, tuple[OrganizationEntitlement, Capability]] = {}
    for ent, cap in rows:
        prev = by_key.get(ent.capability_key)
        if prev is None:
            by_key[ent.capability_key] = (ent, cap)
            continue
        prev_ent = prev[0]
        if ent.source == "override":
            by_key[ent.capability_key] = (ent, cap)
        elif prev_ent.source != "override" and ent.source == "promotion":
            by_key[ent.capability_key] = (ent, cap)

    out: list[dict[str, Any]] = []
    for key in sorted(by_key.keys()):
        ent, cap = by_key[key]
        out.append(
            {
                "capability_key": key,
                "kind": cap.kind,
                "title": cap.title,
                "value_json": ent.value_json or {},
                "source": ent.source,
                "enabled": _entitlement_enabled(ent, now=now),
                "valid_until": ent.valid_until,
            }
        )
    return out


async def get_current_entitlements(db: AsyncSession, user: User) -> dict[str, Any]:
    slug = (user.org_id or "").strip()
    if not slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organization required",
        )
    org = (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found")

    membership = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == org.id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a member")

    subscription = (
        await db.execute(
            select(OrganizationSubscription)
            .where(OrganizationSubscription.organization_id == org.id)
            .order_by(OrganizationSubscription.created_at.desc())
        )
    ).scalars().first()

    now = datetime.now(UTC)
    rows = list(
        (
            await db.execute(
                select(OrganizationEntitlement, Capability)
                .join(Capability, Capability.key == OrganizationEntitlement.capability_key)
                .where(OrganizationEntitlement.organization_id == org.id)
            )
        ).all()
    )
    entitlements = _effective_rows(rows, now=now)
    modules = modules_for_org(
        sorted(
            e["capability_key"]
            for e in entitlements
            if e["kind"] == "module" and e["enabled"]
        ),
        org_id=slug,
    )

    return {
        "organization_id": org.id,
        "organization_slug": org.slug,
        "entitlements_version": org.entitlements_version,
        "subscription": (
            {
                "id": subscription.id,
                "offering_id": subscription.offering_id,
                "status": subscription.status,
                "source": subscription.source,
            }
            if subscription
            else None
        ),
        "modules": modules,
        "entitlements": entitlements,
    }
