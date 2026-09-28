"""TenantContext resolution and dual-read comparison (Slice 3).

Access decisions stay on legacy User.role / User.modules / User.org_id.
This module only builds the membership-derived view and reports mismatches.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Capability,
    MembershipModuleGrant,
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    User,
)
from app.roles import is_org_admin_membership

logger = logging.getLogger("office.auth.dual_read")

MISMATCH_MISSING_ORG = "missing_org"
MISMATCH_MISSING_MEMBERSHIP = "missing_membership"
MISMATCH_MISSING_SUBSCRIPTION = "missing_subscription"
MISMATCH_ROLE = "role_mismatch"
MISMATCH_MODULE_LOSS = "module_loss"


@dataclass
class TenantContext:
    user: User
    organization: Organization | None = None
    membership: OrganizationMembership | None = None
    subscription: OrganizationSubscription | None = None
    role: str | None = None
    modules: list[str] = field(default_factory=list)


def _entitlement_enabled(ent: OrganizationEntitlement, *, now: datetime) -> bool:
    value = ent.value_json if isinstance(ent.value_json, dict) else {}
    if value.get("enabled") is False:
        return False
    # Absent "enabled" still counts as enabled when the entitlement row exists.
    if ent.valid_until is not None:
        valid_until = ent.valid_until
        if valid_until.tzinfo is None:
            valid_until = valid_until.replace(tzinfo=UTC)
        if valid_until <= now:
            return False
    return True


def roles_compatible(legacy_role: str, membership_role: str | None) -> bool:
    if membership_role is None:
        return False
    if legacy_role == "admin":
        return membership_role in ("owner", "admin")
    if legacy_role == "integrator":
        return membership_role == "integrator"
    return legacy_role == membership_role


def compare_legacy_vs_tenant(user: User, ctx: TenantContext) -> list[str]:
    """Return mismatch codes. Empty list = dual-read match for access-relevant fields."""
    codes: list[str] = []
    if ctx.organization is None:
        codes.append(MISMATCH_MISSING_ORG)
        return codes
    if ctx.membership is None:
        codes.append(MISMATCH_MISSING_MEMBERSHIP)
        return codes
    if ctx.subscription is None:
        codes.append(MISMATCH_MISSING_SUBSCRIPTION)

    if not roles_compatible(user.role, ctx.role):
        codes.append(MISMATCH_ROLE)

    legacy_modules = {m for m in (user.modules or []) if isinstance(m, str) and m}
    effective = set(ctx.modules)
    if legacy_modules - effective:
        codes.append(MISMATCH_MODULE_LOSS)
    return codes


async def _entitled_module_keys(db: AsyncSession, organization_id: str, *, now: datetime) -> set[str]:
    rows = list(
        (
            await db.execute(
                select(OrganizationEntitlement, Capability)
                .join(Capability, Capability.key == OrganizationEntitlement.capability_key)
                .where(
                    OrganizationEntitlement.organization_id == organization_id,
                    Capability.kind == "module",
                )
            )
        ).all()
    )
    out: set[str] = set()
    for ent, cap in rows:
        if _entitlement_enabled(ent, now=now):
            out.add(cap.key)
    return out


async def _membership_grant_keys(db: AsyncSession, membership_id: str) -> set[str]:
    rows = (
        await db.execute(
            select(MembershipModuleGrant.module_key).where(
                MembershipModuleGrant.membership_id == membership_id
            )
        )
    ).scalars().all()
    return {k for k in rows if k}


async def resolve_tenant_context(db: AsyncSession, user: User) -> TenantContext:
    """Build membership-derived context for user.org_id slug. Never raises for missing rows."""
    ctx = TenantContext(user=user)
    slug = (user.org_id or "").strip()
    if not slug:
        return ctx

    org = (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none()
    if org is None:
        return ctx
    ctx.organization = org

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
        return ctx
    ctx.membership = membership
    ctx.role = membership.role

    subscription = (
        await db.execute(
            select(OrganizationSubscription).where(
                OrganizationSubscription.organization_id == org.id,
                OrganizationSubscription.status == "active",
            )
        )
    ).scalar_one_or_none()
    ctx.subscription = subscription

    now = datetime.now(UTC)
    entitled = await _entitled_module_keys(db, org.id, now=now)
    if is_org_admin_membership(membership.role):
        ctx.modules = sorted(entitled)
    else:
        grants = await _membership_grant_keys(db, membership.id)
        ctx.modules = sorted(entitled & grants)
    return ctx


async def dual_read_mismatches(db: AsyncSession, user: User) -> list[str]:
    ctx = await resolve_tenant_context(db, user)
    return compare_legacy_vs_tenant(user, ctx)


async def maybe_log_dual_read(db: AsyncSession, user: User) -> None:
    """Compare and log when AUTH_DUAL_READ is on. Never raises into the request path."""
    from app.config import settings

    if not settings.auth_dual_read:
        return
    try:
        codes = await dual_read_mismatches(db, user)
    except Exception:
        logger.exception("dual_read_error user_id=%s", user.id)
        return
    if codes:
        logger.warning(
            "dual_read_mismatch user_id=%s codes=%s",
            user.id,
            ",".join(codes),
        )


async def audit_all_live_users(db: AsyncSession) -> dict[str, Any]:
    """Read-only report for ops: counts of mismatches across live users."""
    users = list(
        (await db.execute(select(User).where(User.deleted_at.is_(None)).order_by(User.email)))
        .scalars()
        .all()
    )
    by_code: dict[str, int] = {}
    mismatched: list[dict[str, Any]] = []
    for user in users:
        codes = await dual_read_mismatches(db, user)
        if not codes:
            continue
        for code in codes:
            by_code[code] = by_code.get(code, 0) + 1
        mismatched.append({"user_id": user.id, "email": user.email, "codes": codes})
    return {
        "live_users": len(users),
        "mismatched_users": len(mismatched),
        "by_code": by_code,
        "samples": mismatched[:20],
    }
