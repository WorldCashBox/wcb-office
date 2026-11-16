"""Client entitlement readout for active org."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Capability,
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    User,
)
from app.services.entitlements.resolution import organization_access, module_keys, resolve_rows


def _effective_rows(
    rows: list[tuple[OrganizationEntitlement, Capability]],
    *,
    now: datetime,
) -> list[dict[str, Any]]:
    """Override wins over offering/promotion for the same capability_key."""
    return resolve_rows(rows, now=now)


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

    subscription, entitlements = await organization_access(db, org)
    modules = sorted(module_keys(entitlements))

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
