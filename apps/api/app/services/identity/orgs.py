"""List orgs, create org, and switch current organization (updates User.org_id for JWT)."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.models import (
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    Session,
    User,
)
from app.roles import legacy_role_from_membership
from app.sessions import issue_session


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    if not base:
        base = "org"
    return base[:80]


async def _unique_slug(db: AsyncSession, base: str) -> str:
    slug = base
    n = 0
    while True:
        hit = (
            await db.execute(select(Organization).where(Organization.slug == slug))
        ).scalar_one_or_none()
        if hit is None:
            return slug
        n += 1
        slug = f"{base}-{n}"


async def list_user_organizations(
    db: AsyncSession, user: User
) -> list[tuple[Organization, OrganizationMembership]]:
    rows = (
        await db.execute(
            select(Organization, OrganizationMembership)
            .join(
                OrganizationMembership,
                OrganizationMembership.organization_id == Organization.id,
            )
            .where(
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
                Organization.status == "active",
            )
            .order_by(Organization.name)
        )
    ).all()
    return [(org, mem) for org, mem in rows]


async def create_organization_for_user(
    db: AsyncSession,
    *,
    user: User,
    name: str,
    device_meta: dict | None = None,
    current_session_id: str | None = None,
) -> tuple[User, Organization, OrganizationMembership, Session | None, str | None]:
    """Create org + owner membership + default offering; switch user onto it."""
    from app.services.identity.offering import ensure_default_signup_offering, offering_module_keys

    org_name = (name or "").strip()
    if not org_name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Organization name required")

    slug_base = _slugify(org_name)
    taken = (
        await db.execute(select(Organization).where(Organization.slug == slug_base))
    ).scalar_one_or_none()
    if taken is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Организация с таким названием уже есть. Выберите другое название.",
        )

    offering = await ensure_default_signup_offering(db)
    slug = await _unique_slug(db, slug_base)
    module_keys = await offering_module_keys(db, offering, org_slug=slug)

    org = Organization(
        id=str(uuid4()),
        name=org_name,
        slug=slug,
        status="active",
        entitlements_version=1,
    )
    db.add(org)
    await db.flush()

    membership = OrganizationMembership(
        id=str(uuid4()),
        organization_id=org.id,
        user_id=user.id,
        role="owner",
        status="active",
    )
    db.add(membership)
    db.add(
        OrganizationSubscription(
            id=str(uuid4()),
            organization_id=org.id,
            offering_id=offering.id,
            status="active",
            source="create",
        )
    )
    for key in module_keys:
        db.add(
            OrganizationEntitlement(
                id=str(uuid4()),
                organization_id=org.id,
                capability_key=key,
                value_json={"enabled": True},
                source="offering",
            )
        )
    await db.flush()

    return await switch_organization(
        db,
        user=user,
        organization_id=org.id,
        device_meta=device_meta,
        current_session_id=current_session_id,
    )


async def switch_organization(
    db: AsyncSession,
    *,
    user: User,
    organization_id: str,
    device_meta: dict | None = None,
    current_session_id: str | None = None,
) -> tuple[User, Organization, OrganizationMembership, Session | None, str | None]:
    """Switch active org: set User.org_id slug; issue new session when sessions enabled.

    Returns (user, org, membership, new_session_or_none, raw_refresh_or_none).
    """
    from app.services.entitlements.materialize import (
        dual_write_user_modules,
        entitled_module_keys,
        modules_for_membership,
    )

    membership = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == organization_id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found")

    org = await db.get(Organization, organization_id)
    if org is None or org.status != "active" or not (org.slug or "").strip():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found")

    user.org_id = org.slug  # type: ignore[assignment]
    user.role = legacy_role_from_membership(membership.role)
    user.modules = await modules_for_membership(
        db,
        entitled=await entitled_module_keys(db, org.id),
        slug=org.slug,
        membership=membership,
        prev_modules=user.modules,
    )
    # This device may already carry the target org as a projection (session_context),
    # which is not a pending change. Mark the default row dirty so it is written.
    for key in ("org_id", "role", "modules"):
        flag_modified(user, key)

    # End only this device's previous session. Other devices keep their own
    # org (Session.organization_id), so they stay signed in.
    now = datetime.now(UTC)
    current = (
        await db.execute(
            select(Session).where(
                Session.id == current_session_id,
                Session.user_id == user.id,
                Session.status == "active",
            )
        )
    ).scalars().all() if current_session_id else []
    for sess in current:
        sess.status = "revoked"
        sess.revoked_at = now
        sess.revoke_reason = "org_switch"

    await dual_write_user_modules(db, org)

    from app.config import settings

    new_session: Session | None = None
    raw_refresh: str | None = None
    if settings.auth_server_sessions:
        new_session, raw_refresh = await issue_session(db, user, device_meta=device_meta)
    await db.flush()
    return user, org, membership, new_session, raw_refresh


async def revoke_all_sessions(db: AsyncSession, user: User) -> int:
    now = datetime.now(UTC)
    rows = (
        await db.execute(
            select(Session).where(Session.user_id == user.id, Session.status == "active")
        )
    ).scalars().all()
    for sess in rows:
        sess.status = "revoked"
        sess.revoked_at = now
        sess.revoke_reason = "logout_all"
    await db.flush()
    return len(rows)
