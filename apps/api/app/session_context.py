"""Per-device org context.

User.org_id, User.role and User.modules are one row per person, but each
device session is bound to one organization. Before a request uses the user,
the device session's org, role and modules are copied onto the in-memory user.
set_committed_value keeps those copies out of the UPDATE, so a request never
writes one device's org into the user row for another device.
"""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.models import Organization, OrganizationMembership, Session, User
from sqlalchemy import select
from app.roles import legacy_role_from_membership
from app.services.entitlements.materialize import entitled_module_keys, modules_for_membership


async def apply_legacy_access(db: AsyncSession, user: User) -> None:
    """Re-evaluate JWT-only sessions against current membership and subscription."""
    org = (await db.execute(select(Organization).where(
        Organization.slug == (user.org_id or "").strip()
    ))).scalar_one_or_none()
    membership = None
    if org is not None and org.status == "active":
        membership = (await db.execute(select(OrganizationMembership).where(
            OrganizationMembership.organization_id == org.id,
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.status == "active",
        ))).scalar_one_or_none()
    modules = []
    if membership is not None:
        modules = await modules_for_membership(db, entitled=await entitled_module_keys(db, org.id),
                                             slug=org.slug, membership=membership,
                                             prev_modules=user.modules)
    project_device_context(user, org_slug=user.org_id or "",
                           role=legacy_role_from_membership(membership.role) if membership else "viewer",
                           modules=modules)


async def apply_session_context(
    db: AsyncSession,
    *,
    user: User,
    session: Session,
) -> None:
    await apply_membership_context(
        db, user=user, organization_id=session.organization_id, membership_id=session.membership_id
    )


async def apply_membership_context(
    db: AsyncSession,
    *,
    user: User,
    organization_id: str,
    membership_id: str,
) -> None:
    org = await db.get(Organization, organization_id)
    if org is None or org.status != "active" or not (org.slug or "").strip():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Organization inactive")
    membership = await db.get(OrganizationMembership, membership_id)
    if (
        membership is None
        or membership.status != "active"
        or membership.user_id != user.id
        or membership.organization_id != org.id
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Membership not found")

    slug = org.slug.strip()
    modules = await modules_for_membership(
        db,
        entitled=await entitled_module_keys(db, org.id),
        slug=slug,
        membership=membership,
        prev_modules=user.modules if user.org_id == slug else [],
    )
    project_device_context(
        user,
        org_slug=slug,
        role=legacy_role_from_membership(membership.role),
        modules=modules,
    )


def project_device_context(user: User, *, org_slug: str, role: str, modules: list[str]) -> None:
    """Set the device's values on the user object without marking them dirty."""
    set_committed_value(user, "org_id", org_slug)
    set_committed_value(user, "role", role)
    set_committed_value(user, "modules", modules)
