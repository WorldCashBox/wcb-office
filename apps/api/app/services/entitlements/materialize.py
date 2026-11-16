"""Assign subscription / overrides and dual-write User.modules."""

from __future__ import annotations

from datetime import datetime
from uuid import uuid4

from fastapi import HTTPException
from fastapi import status as http_status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    Capability,
    MembershipModuleGrant,
    Offering,
    OfferingItem,
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    OrgSetting,
    User,
)
from app.roles import is_org_admin_membership
from app.services.entitlements.resolution import module_keys, organization_access
from app.tenant_gates import RETIRED_MODULES, module_blocked_for_org, modules_for_org

VALID_SUB_STATUS = frozenset({"active", "grace", "suspended", "cancelled"})


async def _get_org(db: AsyncSession, organization_id: str) -> Organization:
    org = await db.get(Organization, organization_id)
    if org is None:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Organization not found")
    return org


async def _lock_org(db, organization_id):
    org = (await db.execute(select(Organization).where(
        Organization.id == organization_id
    ).with_for_update())).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    return org


async def entitled_module_keys(db: AsyncSession, organization_id: str) -> set[str]:
    org = await _get_org(db, organization_id)
    _, effective = await organization_access(db, org)
    return module_keys(effective)


async def _membership_grant_keys(db: AsyncSession, membership_id: str) -> set[str]:
    rows = (
        await db.execute(
            select(MembershipModuleGrant.module_key).where(
                MembershipModuleGrant.membership_id == membership_id
            )
        )
    ).scalars().all()
    return {k for k in rows if k}


async def workspace_grant_keys(db, *, slug, user_id, entitled):
    row = (await db.execute(select(OrgSetting).where(
        OrgSetting.org_id == slug, OrgSetting.key == "workspace.configuration"
    ))).scalar_one_or_none()
    if row is None or user_id not in (row.value or {}).get("assignments", {}):
        return None  # Legacy membership without explicit workspace assignments.
    from app.workspace_policy import WorkspaceRole, resolve_workspace_policy
    value = row.value
    policy = resolve_workspace_policy(
        organization=slug, catalog=[WorkspaceRole.model_validate(r) for r in value["roles"]],
        assigned=value["assignments"][user_id], entitled_modules=entitled,
    )
    return set(policy.modules), bool(value["assignments"][user_id])


async def sync_membership_module_grants(
    db: AsyncSession,
    membership_id: str,
    modules: list[str],
) -> None:
    """Replace membership_module_grants with the given module keys."""
    wanted = {
        m for m in modules if isinstance(m, str) and m.strip() and m not in RETIRED_MODULES
    }
    existing = list(
        (
            await db.execute(
                select(MembershipModuleGrant).where(
                    MembershipModuleGrant.membership_id == membership_id
                )
            )
        )
        .scalars()
        .all()
    )
    have = {g.module_key for g in existing}
    for key in sorted(wanted - have):
        db.add(
            MembershipModuleGrant(
                id=str(uuid4()),
                membership_id=membership_id,
                module_key=key,
            )
        )
    for grant in existing:
        if grant.module_key not in wanted:
            await db.delete(grant)
    await db.flush()


async def dual_write_user_modules(db: AsyncSession, org: Organization) -> None:
    """Sync User.modules for users whose active org slug matches this org."""
    slug = (org.slug or "").strip()
    if not slug:
        return
    entitled = await entitled_module_keys(db, org.id)
    memberships = list(
        (
            await db.execute(
                select(OrganizationMembership).where(
                    OrganizationMembership.organization_id == org.id,
                    OrganizationMembership.status == "active",
                )
            )
        ).scalars().all()
    )
    by_user = {m.user_id: m for m in memberships}
    users = list(
        (
            await db.execute(
                select(User).where(
                    User.org_id == slug,
                    User.deleted_at.is_(None),
                )
            )
        ).scalars().all()
    )
    for user in users:
        membership = by_user.get(user.id)
        if membership is None:
            continue
        # Preserve legacy explicit assignments before suspension clears the projection.
        if not is_org_admin_membership(membership.role) and user.modules:
            if not await _membership_grant_keys(db, membership.id) and await workspace_grant_keys(
                db, slug=slug, user_id=user.id, entitled=entitled
            ) is None:
                await sync_membership_module_grants(db, membership.id,
                    modules_for_org(list(user.modules), org_id=slug))
        user.modules = await modules_for_membership(
            db,
            entitled=entitled,
            slug=slug,
            membership=membership,
            prev_modules=user.modules,
        )
    await db.flush()


async def modules_for_membership(
    db: AsyncSession,
    *,
    entitled: set[str],
    slug: str,
    membership: OrganizationMembership,
    prev_modules: list | None,
) -> list[str]:
    """Module ids one membership gets in an org.

    Admin: all entitled. Otherwise grants ∩ entitled; without grants, the
    user's previous modules ∩ entitled (same org only).
    """
    if is_org_admin_membership(membership.role):
        raw = sorted(entitled)
    else:
        workspaces = await workspace_grant_keys(db, slug=slug, user_id=membership.user_id, entitled=entitled)
        if workspaces is not None:
            modules, assigned = workspaces
            if not assigned:
                return []
            explicit = await _membership_grant_keys(db, membership.id)
            return modules_for_org(sorted(entitled & (modules | explicit)), org_id=slug)
        grants = await _membership_grant_keys(db, membership.id)
        if grants:
            raw = sorted(entitled & grants)
        else:
            # Soft grant ∩ entitled. Never re-hydrate WCB_ONLY from a prior
            # wcb membership into an external org (modules_for_org also strips;
            # CONTENT_PILOT_ORGS may keep content).
            prev = {m for m in (prev_modules or []) if isinstance(m, str) and m}
            # Revoking the final grant must not revive the private report.
            prev.discard("sbis-msa")
            prev = {m for m in prev if not module_blocked_for_org(m, slug)}
            raw = sorted(entitled & prev) if prev else []
    return modules_for_org(raw, org_id=slug)


async def bump_version(db: AsyncSession, org: Organization) -> int:
    org.entitlements_version = int(org.entitlements_version or 0) + 1
    await db.flush()
    return org.entitlements_version


async def refresh_offering_subscribers(db: AsyncSession, offering: Offering) -> None:
    """Keep assigned organizations in sync without altering status, source or exceptions."""
    org_ids = (await db.execute(select(OrganizationSubscription.organization_id).where(
        OrganizationSubscription.offering_id == offering.id
    ).distinct())).scalars().all()
    for org_id in sorted(org_ids):
        org = (await db.execute(select(Organization).where(
            Organization.id == org_id
        ).with_for_update())).scalar_one()
        # Only the current subscription may update an organization's copied tariff.
        sub = (await db.execute(select(OrganizationSubscription).where(
            OrganizationSubscription.organization_id == org.id
        ).order_by(OrganizationSubscription.created_at.desc(), OrganizationSubscription.id.desc()))).scalars().first()
        if sub is None or sub.offering_id != offering.id:
            continue
        await _replace_offering_entitlements(db, org, offering)
        await bump_version(db, org)
        await dual_write_user_modules(db, org)


async def _replace_offering_entitlements(
    db: AsyncSession,
    org: Organization,
    offering: Offering | None,
) -> None:
    await db.execute(
        delete(OrganizationEntitlement).where(
            OrganizationEntitlement.organization_id == org.id,
            OrganizationEntitlement.source == "offering",
        )
    )
    await db.flush()
    if offering is None:
        return
    items = list(
        (
            await db.execute(
                select(OfferingItem).where(OfferingItem.offering_id == offering.id)
            )
        ).scalars().all()
    )
    org_slug = (org.slug or "").strip()
    for item in items:
        if module_blocked_for_org(item.capability_key, org_slug):
            continue
        db.add(
            OrganizationEntitlement(
                id=str(uuid4()),
                organization_id=org.id,
                capability_key=item.capability_key,
                value_json=dict(item.value_json or {"enabled": True}),
                source="offering",
            )
        )
    await db.flush()


async def put_subscription(
    db: AsyncSession,
    organization_id: str,
    *,
    offering_id: str | None = None,
    sub_status: str = "active",
) -> OrganizationSubscription:
    if sub_status not in VALID_SUB_STATUS:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="Invalid status")
    offering: Offering | None = None
    if offering_id:
        # Use the same tariff -> organization lock order as tariff editing.
        offering = (await db.execute(select(Offering).where(
            Offering.id == offering_id
        ).with_for_update())).scalar_one_or_none()
        if offering is None:
            raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Offering not found")
    org = await _lock_org(db, organization_id)

    existing = (
        await db.execute(
            select(OrganizationSubscription)
            .where(OrganizationSubscription.organization_id == org.id)
            .order_by(OrganizationSubscription.created_at.desc())
        )
    ).scalars().first()

    if offering is not None and offering.status != "active" and (existing is None or existing.offering_id != offering.id):
        raise HTTPException(status_code=400, detail="Offering must be active")

    if existing is None:
        sub = OrganizationSubscription(
            id=str(uuid4()),
            organization_id=org.id,
            offering_id=offering.id if offering else None,
            status=sub_status,
            source="manual",
        )
        db.add(sub)
    else:
        sub = existing
        sub.offering_id = offering.id if offering else None
        sub.status = sub_status
        sub.source = "manual"
    await db.flush()

    await _replace_offering_entitlements(db, org, offering)
    await bump_version(db, org)
    await dual_write_user_modules(db, org)
    return sub


async def put_override(
    db: AsyncSession,
    organization_id: str,
    capability_key: str,
    *,
    value_json: dict | None = None,
    valid_until: datetime | None = None,
) -> OrganizationEntitlement:
    org = await _lock_org(db, organization_id)
    key = (capability_key or "").strip()
    if not key:
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST, detail="capability_key required"
        )
    if module_blocked_for_org(key, (org.slug or "").strip()):
        raise HTTPException(
            status_code=http_status.HTTP_400_BAD_REQUEST,
            detail=f"Module {key} is WCB-only until tenant isolation lands",
        )
    cap = await db.get(Capability, key)
    if cap is None:
        raise HTTPException(status_code=http_status.HTTP_400_BAD_REQUEST, detail="Unknown capability")
    value = value_json if isinstance(value_json, dict) else {"enabled": True}

    existing = (
        await db.execute(
            select(OrganizationEntitlement).where(
                OrganizationEntitlement.organization_id == org.id,
                OrganizationEntitlement.capability_key == key,
                OrganizationEntitlement.source == "override",
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        ent = OrganizationEntitlement(
            id=str(uuid4()),
            organization_id=org.id,
            capability_key=key,
            value_json=value,
            source="override",
            valid_until=valid_until,
        )
        db.add(ent)
    else:
        ent = existing
        ent.value_json = value
        ent.valid_until = valid_until
    await db.flush()
    await bump_version(db, org)
    await dual_write_user_modules(db, org)
    return ent


async def delete_override(
    db: AsyncSession,
    organization_id: str,
    capability_key: str,
) -> None:
    org = await _lock_org(db, organization_id)
    key = (capability_key or "").strip()
    existing = (
        await db.execute(
            select(OrganizationEntitlement).where(
                OrganizationEntitlement.organization_id == org.id,
                OrganizationEntitlement.capability_key == key,
                OrganizationEntitlement.source.in_(["override", "manual"]),
            )
        )
    ).scalars().all()
    if not existing:
        raise HTTPException(status_code=http_status.HTTP_404_NOT_FOUND, detail="Override not found")
    for row in existing:
        await db.delete(row)
    await db.flush()
    await bump_version(db, org)
    await dual_write_user_modules(db, org)
