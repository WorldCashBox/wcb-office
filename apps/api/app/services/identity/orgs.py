"""List orgs and switch current organization (updates User.org_id for JWT)."""

from __future__ import annotations

from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Organization, OrganizationMembership, Session, User
from app.sessions import issue_session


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


async def switch_organization(
    db: AsyncSession,
    *,
    user: User,
    organization_id: str,
    device_meta: dict | None = None,
) -> tuple[User, Organization, OrganizationMembership, Session | None, str | None]:
    """Switch active org: set User.org_id slug; issue new session when sessions enabled.

    Returns (user, org, membership, new_session_or_none, raw_refresh_or_none).
    """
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

    # Revoke prior active sessions (org-scoped replacement)
    now = datetime.now(UTC)
    prior = (
        await db.execute(
            select(Session).where(Session.user_id == user.id, Session.status == "active")
        )
    ).scalars().all()
    for sess in prior:
        sess.status = "revoked"
        sess.revoked_at = now
        sess.revoke_reason = "org_switch"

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
