"""Add one missing default workspace to an existing org without changing assignments.

Dry-run by default. Back up the database before using --apply.
"""
from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from sqlalchemy import select

from app.database import SessionLocal
from app.models import Organization, OrgSetting
from app.routers.workspaces import KEY, configuration
from app.services import audit
from app.workspace_policy import default_workspace_roles


async def run(slug: str, key: str, apply: bool) -> None:
    preset = next((r for r in default_workspace_roles(slug) if r.key == key), None)
    if preset is None:
        raise SystemExit("Unknown preset for this organization")
    async with SessionLocal() as db:
        org = (await db.execute(select(Organization).where(
            Organization.slug == slug, Organization.status == "active"
        ).with_for_update())).scalar_one()
        row, config = await configuration(db, slug)
        if any(r.key == key for r in config.roles):
            print("Preset already available; no changes")
            return
        print(f"Add {key} to {slug}; assignments and existing roles unchanged")
        if not apply:
            print("Dry-run; use --apply after database backup")
            return
        config.roles.append(preset)
        config.version += 1
        if row is None:
            row = OrgSetting(org_id=slug, key=KEY)
            db.add(row)
        row.value = config.model_dump(mode="json")
        await audit.record(db, action="workspace_preset_add", org_id=slug,
                           entity_type="organization", entity_id=org.id,
                           meta={"role": key, "version": config.version})
        await db.commit()
        print(f"Saved version {config.version}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--role", required=True)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    asyncio.run(run(args.org, args.role, args.apply))
