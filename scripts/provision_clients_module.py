"""Register the `clients` module capability and, only on request, enable it for one organization.

    python scripts/provision_clients_module.py --register
    python scripts/provision_clients_module.py --enable-org wcb

Without any flag it only prints what exists. `--register` creates the capability
(nobody gets the module). `--enable-org SLUG` additionally writes an override
entitlement for that organization; run it only after the release is deployed.
Never sends mail and prints no secrets.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import Capability, Organization  # noqa: E402
from app.services import audit  # noqa: E402
from app.services.entitlements.materialize import dual_write_user_modules, put_override  # noqa: E402

KEY = "clients"


async def run(register: bool, enable_org: str | None) -> None:
    async with SessionLocal() as db:
        cap = await db.get(Capability, KEY)
        print(f"capability {KEY}: {'exists' if cap else 'missing'}")
        if register and cap is None:
            db.add(Capability(key=KEY, kind="module", title="Клиенты",
                              description="CRM менеджеров: клиенты, контакты, сделки, лента", meta={}))
            await db.flush()
            await audit.record(db, action="clients_module_register", entity_type="capability", entity_id=KEY)
            print("capability registered (no organization has it yet)")
        if enable_org:
            if await db.get(Capability, KEY) is None:
                raise SystemExit("Register the capability first (--register)")
            org = (await db.execute(select(Organization).where(
                Organization.slug == enable_org, Organization.status == "active"))).scalar_one()
            await put_override(db, org.id, KEY, value_json={"enabled": True})
            await dual_write_user_modules(db, org)
            await audit.record(db, action="clients_module_enable", org_id=org.slug,
                               entity_type="organization", entity_id=org.id, meta={"module": KEY})
            print(f"module enabled for organization {org.slug}")
        await db.commit()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--register", action="store_true")
    parser.add_argument("--enable-org", metavar="SLUG")
    args = parser.parse_args()
    asyncio.run(run(args.register, args.enable_org))
