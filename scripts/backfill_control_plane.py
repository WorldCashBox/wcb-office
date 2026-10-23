"""Idempotent control-plane backfill from legacy User.org_id / role / modules.

Does not change auth behavior or User columns. Safe to re-run.
"""

from __future__ import annotations

import asyncio
import sys
from collections import defaultdict
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "apps" / "api"
if str(API) not in sys.path:
    sys.path.insert(0, str(API))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from sqlalchemy import select  # noqa: E402

from app.config import settings  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    Capability,
    MembershipModuleGrant,
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    User,
)
from app.services.modules import load_modules  # noqa: E402

ORG_NAME_OVERRIDES = {"wcb": "WorldCashBox"}
ENTITLEMENT_SOURCE = "manual"
ENABLED_VALUE = {"enabled": True}


def _org_name(slug: str) -> str:
    return ORG_NAME_OVERRIDES.get(slug, slug)


def _mapped_membership_role(user_role: str, *, is_owner: bool) -> str:
    if is_owner:
        return "owner"
    if user_role == "admin":
        return "admin"
    if user_role == "viewer":
        return "viewer"
    return "manager"


def _pick_owner_user_id(
    users: list[User], existing_owner_user_ids: list[str] | None = None
) -> str:
    """Keep an existing owner; else earliest admin; else earliest user.

    Memberships can span organizations, so an existing owner need not have the
    same legacy ``User.org_id`` as this organization. Prefer an owner who is in
    this organization's legacy user set when possible, then the oldest owner.
    """
    user_ids = {user.id for user in users}
    owners = existing_owner_user_ids or []
    matching_owners = [user_id for user_id in owners if user_id in user_ids]
    if matching_owners:
        return matching_owners[0]
    if owners:
        return owners[0]
    admins = sorted(
        [u for u in users if u.role == "admin"],
        key=lambda u: (u.created_at is None, u.created_at, u.id),
    )
    if admins:
        return admins[0].id
    ordered = sorted(users, key=lambda u: (u.created_at is None, u.created_at, u.id))
    return ordered[0].id


async def _ensure_capability(
    db,
    *,
    key: str,
    kind: str,
    title: str,
    description: str,
) -> None:
    row = await db.get(Capability, key)
    if row is None:
        db.add(
            Capability(
                key=key,
                kind=kind,
                title=title,
                description=description,
                meta={},
            )
        )
        return
    # Fill empty display fields on re-run; do not overwrite curated titles.
    if not row.title and title:
        row.title = title
    if not row.description and description:
        row.description = description


async def _ensure_org(db, slug: str) -> Organization:
    result = await db.execute(select(Organization).where(Organization.slug == slug))
    org = result.scalar_one_or_none()
    if org is not None:
        if org.status != "active":
            org.status = "active"
        return org
    org = Organization(
        id=str(uuid4()),
        name=_org_name(slug),
        slug=slug,
        status="active",
        entitlements_version=0,
    )
    db.add(org)
    await db.flush()
    return org


async def _ensure_membership(
    db,
    *,
    org: Organization,
    user: User,
    desired_role: str,
) -> OrganizationMembership:
    result = await db.execute(
        select(OrganizationMembership).where(
            OrganizationMembership.organization_id == org.id,
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.status == "active",
        )
    )
    membership = result.scalar_one_or_none()
    if membership is None:
        membership = OrganizationMembership(
            id=str(uuid4()),
            organization_id=org.id,
            user_id=user.id,
            role=desired_role,
            status="active",
        )
        db.add(membership)
        await db.flush()
        return membership

    # Never demote an existing owner on re-run.
    if membership.role == "owner":
        return membership
    if membership.role != desired_role:
        membership.role = desired_role
    return membership


async def _sync_grants(db, membership: OrganizationMembership, modules: list[str]) -> int:
    wanted = {m for m in modules if isinstance(m, str) and m.strip()}
    result = await db.execute(
        select(MembershipModuleGrant).where(MembershipModuleGrant.membership_id == membership.id)
    )
    existing = list(result.scalars().all())
    have = {g.module_key for g in existing}
    created = 0
    for key in sorted(wanted - have):
        db.add(
            MembershipModuleGrant(
                id=str(uuid4()),
                membership_id=membership.id,
                module_key=key,
            )
        )
        created += 1
    for grant in existing:
        if grant.module_key not in wanted:
            await db.delete(grant)
    await db.flush()
    return created


async def _ensure_subscription(db, org: Organization) -> None:
    result = await db.execute(
        select(OrganizationSubscription).where(
            OrganizationSubscription.organization_id == org.id,
            OrganizationSubscription.status == "active",
        )
    )
    if result.scalar_one_or_none() is not None:
        return
    db.add(
        OrganizationSubscription(
            id=str(uuid4()),
            organization_id=org.id,
            offering_id=None,
            status="active",
            source="manual",
        )
    )


async def _ensure_entitlement(db, org: Organization, capability_key: str) -> bool:
    result = await db.execute(
        select(OrganizationEntitlement).where(
            OrganizationEntitlement.organization_id == org.id,
            OrganizationEntitlement.capability_key == capability_key,
            OrganizationEntitlement.source == ENTITLEMENT_SOURCE,
        )
    )
    if result.scalar_one_or_none() is not None:
        return False
    db.add(
        OrganizationEntitlement(
            id=str(uuid4()),
            organization_id=org.id,
            capability_key=capability_key,
            value_json=dict(ENABLED_VALUE),
            source=ENTITLEMENT_SOURCE,
        )
    )
    return True


async def run_backfill() -> int:
    catalog = load_modules()
    catalog_by_id = {m.id: m for m in catalog}

    async with SessionLocal() as db:
        live = list(
            (
                await db.execute(select(User).where(User.deleted_at.is_(None)).order_by(User.created_at, User.id))
            )
            .scalars()
            .all()
        )

        orphans: list[str] = []
        by_org: dict[str, list[User]] = defaultdict(list)
        for user in live:
            slug = (user.org_id or "").strip()
            if not slug:
                orphans.append(user.email)
                continue
            by_org[slug].append(user)

        report_orgs: list[dict] = []
        total_memberships = 0
        total_grants = 0
        total_entitlements = 0

        # Capabilities from catalog first (shared across orgs).
        for mod in catalog:
            await _ensure_capability(
                db,
                key=mod.id,
                kind="module",
                title=mod.name,
                description=mod.description or "",
            )

        for slug, users in sorted(by_org.items()):
            org = await _ensure_org(db, slug)

            existing_owners = list(
                await db.execute(
                    select(OrganizationMembership).where(
                        OrganizationMembership.organization_id == org.id,
                        OrganizationMembership.status == "active",
                        OrganizationMembership.role == "owner",
                    ).order_by(
                        OrganizationMembership.created_at,
                        OrganizationMembership.id,
                    )
                )
            ).scalars().all()
            owner_id = _pick_owner_user_id(
                users, [membership.user_id for membership in existing_owners]
            )

            owner_label = next(
                (u.email for u in users if u.id == owner_id), "existing member"
            )
            module_keys: set[str] = set(catalog_by_id)
            for user in users:
                mods = user.modules if isinstance(user.modules, list) else []
                for key in mods:
                    if isinstance(key, str) and key.strip():
                        module_keys.add(key)

            for key in sorted(module_keys):
                if key in catalog_by_id:
                    continue
                await _ensure_capability(
                    db,
                    key=key,
                    kind="module",
                    title=key,
                    description="",
                )

            entitlement_keys = set(module_keys)
            if slug == "wcb":
                await _ensure_capability(
                    db,
                    key="internal_only",
                    kind="feature",
                    title="WCB internal",
                    description="Internal-only WCB operations",
                )
                entitlement_keys.add("internal_only")

            org_grants = 0
            org_ents = 0
            for user in users:
                desired = _mapped_membership_role(user.role, is_owner=(user.id == owner_id))
                membership = await _ensure_membership(
                    db, org=org, user=user, desired_role=desired
                )
                total_memberships += 1
                mods = user.modules if isinstance(user.modules, list) else []
                org_grants += await _sync_grants(db, membership, mods)

            await _ensure_subscription(db, org)
            for key in sorted(entitlement_keys):
                if await _ensure_entitlement(db, org, key):
                    org_ents += 1

            total_grants += org_grants
            total_entitlements += org_ents
            report_orgs.append(
                {
                    "slug": slug,
                    "org_id": org.id,
                    "users": len(users),
                    "owner_label": owner_label,
                    "grants_created": org_grants,
                    "entitlements_created": org_ents,
                }
            )

        await db.commit()

        # Validation after commit
        ok = True
        for slug, users in sorted(by_org.items()):
            org = (
                await db.execute(select(Organization).where(Organization.slug == slug))
            ).scalar_one()
            memberships = list(
                (
                    await db.execute(
                        select(OrganizationMembership).where(
                            OrganizationMembership.organization_id == org.id,
                            OrganizationMembership.status == "active",
                        )
                    )
                )
                .scalars()
                .all()
            )
            by_user = {m.user_id: m for m in memberships}
            for user in users:
                if user.id not in by_user:
                    print(f"FAIL: live user {user.email} has no active membership in {slug}")
                    ok = False
            owners = [m for m in memberships if m.role == "owner"]
            if not owners:
                print(f"FAIL: org {slug} has no active owner")
                ok = False

        # Every live non-orphan user must have ≥1 active membership (multi-org is allowed).
        for user in live:
            if not (user.org_id or "").strip():
                continue
            ms = list(
                (
                    await db.execute(
                        select(OrganizationMembership).where(
                            OrganizationMembership.user_id == user.id,
                            OrganizationMembership.status == "active",
                        )
                    )
                )
                .scalars()
                .all()
            )
            if len(ms) < 1:
                print(f"FAIL: user {user.email} has no active memberships")
                ok = False
                continue
            # Active JWT org must still be one of the memberships.
            org_slugs = set()
            for m in ms:
                org = await db.get(Organization, m.organization_id)
                if org is not None and (org.slug or "").strip():
                    org_slugs.add(org.slug.strip())
            if (user.org_id or "").strip() not in org_slugs:
                print(
                    f"FAIL: user {user.email} active org_id={user.org_id!r} "
                    f"not in memberships {sorted(org_slugs)}"
                )
                ok = False

        print("backfill control plane")
        print(f"  live_users={len(live)}")
        print(f"  orgs={len(report_orgs)}")
        print(f"  memberships_touched={total_memberships}")
        print(f"  grants_created={total_grants}")
        print(f"  entitlements_created={total_entitlements}")
        for row in report_orgs:
            print(
                f"  org slug={row['slug']} users={row['users']} "
                f"owner={row['owner_label']} "
                f"grants_created={row['grants_created']} "
                f"entitlements_created={row['entitlements_created']}"
            )
        if orphans:
            print(f"  orphans={len(orphans)}: {', '.join(orphans)}")
            ok = False
        else:
            print("  orphans=0")

        if not ok:
            return 1
        print("OK")
        return 0


def main() -> int:
    return asyncio.run(run_backfill())


if __name__ == "__main__":
    raise SystemExit(main())
