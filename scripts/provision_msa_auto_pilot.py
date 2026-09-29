"""Provision Office org msa-auto for Content Hub pilot (idempotent).

Creates organization slug=msa-auto, grants content override entitlement,
disables Sites CMS (sites) for the pilot plan,
optionally creates/invites users when --email is passed.

Usage (on server or with prod DATABASE_URL):
  PYTHONPATH=apps/api python scripts/provision_msa_auto_pilot.py
  PYTHONPATH=apps/api python scripts/provision_msa_auto_pilot.py \\
      --email anastasia@example.com --role manager --name "Анастасия"
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import (  # noqa: E402
    Capability,
    Organization,
    OrganizationMembership,
    OrganizationSubscription,
    User,
)
from app.security import hash_password  # noqa: E402
from app.services.entitlements.materialize import (  # noqa: E402
    dual_write_user_modules,
    put_override,
)
from app.services.identity.offering import ensure_default_signup_offering  # noqa: E402
from app.tenant_gates import CONTENT_PILOT_ORGS  # noqa: E402

ORG_SLUG = "msa-auto"
ORG_NAME = "МСА-Авто"


async def ensure_org(db) -> Organization:
    if ORG_SLUG not in CONTENT_PILOT_ORGS:
        raise SystemExit(f"{ORG_SLUG} is not in CONTENT_PILOT_ORGS — update tenant_gates.py first")

    org = (
        await db.execute(select(Organization).where(Organization.slug == ORG_SLUG))
    ).scalar_one_or_none()
    if org is not None:
        print(f"Organization exists: {org.name} id={org.id} slug={org.slug}")
        return org

    offering = await ensure_default_signup_offering(db)
    org = Organization(
        id=str(uuid4()),
        name=ORG_NAME,
        slug=ORG_SLUG,
        status="active",
        entitlements_version=1,
    )
    db.add(org)
    await db.flush()
    db.add(
        OrganizationSubscription(
            id=str(uuid4()),
            organization_id=org.id,
            offering_id=offering.id,
            status="active",
            source="pilot",
        )
    )
    await db.flush()
    print(f"Created organization: {org.name} id={org.id} slug={org.slug}")
    return org


async def ensure_content_capability(db) -> None:
    cap = await db.get(Capability, "content")
    if cap is None:
        db.add(
            Capability(
                key="content",
                kind="module",
                title="Контент",
                description="Content Hub",
                meta={},
            )
        )
        await db.flush()
        print("Created capability: content")


async def ensure_content_entitlement(db, org: Organization) -> None:
    await ensure_content_capability(db)
    await put_override(db, org.id, "content", value_json={"enabled": True})
    await dual_write_user_modules(db, org)
    print("Granted content override entitlement")


async def ensure_sites_disabled(db, org: Organization) -> None:
    """CMS (sites) is not part of the MSA pilot plan — override Starter sellable."""
    cap = await db.get(Capability, "sites")
    if cap is None:
        db.add(
            Capability(
                key="sites",
                kind="module",
                title="Sites CMS",
                description="Сайты / CMS",
                meta={},
            )
        )
        await db.flush()
        print("Created capability: sites")
    await put_override(db, org.id, "sites", value_json={"enabled": False})
    await dual_write_user_modules(db, org)
    print("Disabled sites (CMS) via override")


async def ensure_user(
    db,
    org: Organization,
    *,
    email: str,
    role: str,
    name: str,
    switch_org: bool = False,
) -> None:
    email_n = email.strip().lower()
    membership_role = {
        "admin": "admin",
        "owner": "owner",
        "manager": "manager",
        "viewer": "viewer",
        "integrator": "integrator",
    }.get(role, "manager")
    from app.roles import legacy_role_from_membership

    office_role = legacy_role_from_membership(membership_role)

    user = (
        await db.execute(select(User).where(User.email == email_n, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    password: str | None = None
    if user is None:
        password = token_urlsafe(12)
        user = User(
            id=str(uuid4()),
            email=email_n,
            password_hash=hash_password(password),
            role=office_role,
            org_id=ORG_SLUG,
            modules=["content"],
            name=name or email_n.split("@")[0],
        )
        db.add(user)
        await db.flush()
        print(f"Created user {email_n} (temp password printed once below)")
    else:
        if switch_org:
            user.org_id = ORG_SLUG
            user.role = office_role
            print(f"User exists: {email_n} — switched org_id={ORG_SLUG} role={office_role}")
        else:
            print(f"User exists: {email_n} — keep org_id={user.org_id} (membership only)")
        if name:
            user.name = name

    mem = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == org.id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if mem is None:
        db.add(
            OrganizationMembership(
                id=str(uuid4()),
                organization_id=org.id,
                user_id=user.id,
                role=membership_role,
                status="active",
            )
        )
        await db.flush()
        print(f"Membership {membership_role} for {email_n}")
    else:
        mem.role = membership_role
        print(f"Membership updated to {membership_role} for {email_n}")

    await dual_write_user_modules(db, org)
    if password:
        print(f"TEMP_PASSWORD {email_n}={password}")


async def main() -> None:
    parser = argparse.ArgumentParser(description="Provision MSA-Auto Office pilot org")
    parser.add_argument("--email", action="append", default=[], help="User email (repeatable)")
    parser.add_argument("--role", default="manager", help="Role for --email users")
    parser.add_argument("--name", default="", help="Display name for single --email")
    parser.add_argument(
        "--switch",
        action="store_true",
        help="For existing users, also set User.org_id/role to this org (default: membership only)",
    )
    args = parser.parse_args()

    async with SessionLocal() as db:
        org = await ensure_org(db)
        await ensure_content_entitlement(db, org)
        await ensure_sites_disabled(db, org)
        for i, email in enumerate(args.email):
            await ensure_user(
                db,
                org,
                email=email,
                role=args.role,
                name=args.name if len(args.email) == 1 else "",
                switch_org=args.switch,
            )
        await db.commit()
    print("Done. Login: https://office.worldcashbox.ru → Контент → hub.worldcashbox.ru")


if __name__ == "__main__":
    asyncio.run(main())
