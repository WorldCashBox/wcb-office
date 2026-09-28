#!/usr/bin/env python3
"""Re-apply active subscriptions so orgs pick up newly sellable offering modules (e.g. board).

Usage on server:
  cd /opt/wcb-office && .venv/bin/python scripts/rematerialize_starter_entitlements.py
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select

from app.database import SessionLocal
from app.models import OfferingItem, Organization, OrganizationSubscription, User
from app.services.entitlements.materialize import put_subscription
from app.services.identity.offering import ensure_default_signup_offering


async def main() -> None:
    async with SessionLocal() as db:
        offering = await ensure_default_signup_offering(db)
        items = list(
            (
                await db.execute(
                    select(OfferingItem).where(OfferingItem.offering_id == offering.id)
                )
            )
            .scalars()
            .all()
        )
        print(
            f"Offering {offering.name} id={offering.id} "
            f"items={[i.capability_key for i in items]}"
        )

        orgs = list(
            (await db.execute(select(Organization).where(Organization.slug != "wcb")))
            .scalars()
            .all()
        )
        touched = 0
        for org in orgs:
            sub = (
                await db.execute(
                    select(OrganizationSubscription)
                    .where(OrganizationSubscription.organization_id == org.id)
                    .order_by(OrganizationSubscription.created_at.desc())
                )
            ).scalars().first()
            if sub is None:
                print(f"skip {org.slug}: no subscription")
                continue
            offering_id = sub.offering_id or offering.id
            await put_subscription(
                db,
                org.id,
                offering_id=offering_id,
                sub_status=sub.status or "active",
            )
            users = list(
                (
                    await db.execute(
                        select(User).where(
                            User.org_id == org.slug,
                            User.deleted_at.is_(None),
                        )
                    )
                )
                .scalars()
                .all()
            )
            print(
                f"rematerialized {org.slug}: "
                f"users={[(u.email, list(u.modules or [])) for u in users]}"
            )
            touched += 1
        await db.commit()
        print(f"done, orgs={touched}")


if __name__ == "__main__":
    asyncio.run(main())
