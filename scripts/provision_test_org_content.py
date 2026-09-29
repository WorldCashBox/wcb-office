"""Grant Content Hub to Office org slug=org («Тест») + ensure Hub tenant (idempotent).

Office:
  PYTHONPATH=apps/api python scripts/provision_test_org_content.py

Hub (after Office gate deploy):
  docker compose -f docker-compose.prod.yml exec -T api \\
    python /app/scripts/provision_test_org_hub.py
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import Capability, Organization, OrganizationMembership, User  # noqa: E402
from app.services.entitlements.materialize import dual_write_user_modules, put_override  # noqa: E402
from app.tenant_gates import CONTENT_PILOT_ORGS  # noqa: E402

ORG_SLUG = "org"
MY_EMAIL = "laumetsdima@mail.ru"


async def main() -> None:
    if ORG_SLUG not in CONTENT_PILOT_ORGS:
        raise SystemExit(f"{ORG_SLUG} not in CONTENT_PILOT_ORGS — update tenant_gates.py first")

    async with SessionLocal() as db:
        org = (
            await db.execute(select(Organization).where(Organization.slug == ORG_SLUG))
        ).scalar_one_or_none()
        if org is None:
            raise SystemExit(f"Organization slug={ORG_SLUG} not found")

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

        await put_override(db, org.id, "content", value_json={"enabled": True})
        await dual_write_user_modules(db, org)

        user = (
            await db.execute(
                select(User).where(User.email == MY_EMAIL, User.deleted_at.is_(None))
            )
        ).scalar_one_or_none()
        if user is None:
            raise SystemExit(f"User {MY_EMAIL} not found")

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
                    role="owner",
                    status="active",
                )
            )
            await db.flush()
            print(f"Membership owner for {MY_EMAIL}")
        else:
            print(f"Membership exists role={mem.role} for {MY_EMAIL}")

        # Refresh modules if user is currently on this org
        if (user.org_id or "").strip() == ORG_SLUG:
            await dual_write_user_modules(db, org)
            await db.refresh(user)
            print(f"Active modules for {MY_EMAIL}: {user.modules}")

        await db.commit()
    print(f"Done. Switch to org «Тест» ({ORG_SLUG}) → Контент → hub.worldcashbox.ru")


if __name__ == "__main__":
    asyncio.run(main())
