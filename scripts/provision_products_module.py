"""Enable the products directory for the requested organization and workspace roles."""

import argparse
import asyncio
import sys
from pathlib import Path

from sqlalchemy import select

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.database import SessionLocal  # noqa: E402
from app.models import Capability, Organization, OrgSetting  # noqa: E402
from app.routers.workspaces import KEY, configuration  # noqa: E402
from app.services import audit  # noqa: E402
from app.services.entitlements.materialize import (  # noqa: E402
    entitled_module_keys,
    put_override,
)


async def provision(slug: str, keys: set[str], apply: bool) -> None:
    async with SessionLocal.begin() as db:
        org = await db.scalar(
            select(Organization)
            .where(Organization.slug == slug, Organization.status == "active")
            .with_for_update()
        )
        if org is None:
            raise SystemExit("Unknown or inactive organization")
        row, config = await configuration(db, slug)
        if keys - {role.key for role in config.roles}:
            raise SystemExit("Unknown workspace role")
        entitled = "products" in await entitled_module_keys(db, org.id)
        changes = []
        for index, role in enumerate(config.roles):
            if role.key not in keys or role.full_access:
                continue
            updated = role.model_copy(
                update={
                    "permissions": {
                        **role.permissions,
                        "products": role.permissions.get("products", frozenset())
                        | {"read"},
                    },
                    "defaults": role.defaults.model_copy(
                        update={
                            "modules": tuple(
                                dict.fromkeys((*role.defaults.modules, "products"))
                            ),
                        }
                    ),
                }
            )
            if updated != role:
                config.roles[index] = updated
                changes.append(role.key)
        print(
            f"organization={slug} entitled={entitled} workspaces_to_update={','.join(changes)}"
        )
        if not apply or (entitled and not changes):
            return
        if await db.get(Capability, "products") is None:
            db.add(
                Capability(
                    key="products",
                    kind="module",
                    title="Товары",
                    description="Справочник товаров для клиентов и задач",
                    meta={},
                )
            )
        if changes:
            if row is None:
                row = OrgSetting(org_id=slug, key=KEY)
                db.add(row)
            config.version += 1
            row.value = config.model_dump(mode="json")
        await db.flush()
        await put_override(db, org.id, "products", value_json={"enabled": True})
        await audit.record(
            db,
            org_id=slug,
            action="products.enable",
            entity_type="capability",
            entity_id="products",
            meta={"workspaces": changes},
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--workspace", action="append", default=[])
    parser.add_argument(
        "--apply", action="store_true", help="Write changes. Default is a dry run."
    )
    args = parser.parse_args()
    asyncio.run(provision(args.org, set(args.workspace), args.apply))
