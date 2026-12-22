"""Enable the requests inbox for the requested organization and workspace roles."""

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
    dual_write_user_modules,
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
        entitled = "requests" in await entitled_module_keys(db, org.id)
        changes = []
        for index, role in enumerate(config.roles):
            if role.key not in keys or role.full_access:
                continue
            updated = role.model_copy(
                update={
                    "permissions": {
                        **role.permissions,
                        "requests": role.permissions.get("requests", frozenset()) | {"read", "write"},
                    },
                    "defaults": role.defaults.model_copy(
                        update={
                            "modules": tuple(dict.fromkeys((*role.defaults.modules, "requests"))),
                        }
                    ),
                }
            )
            if updated != role:
                config.roles[index] = updated
                changes.append(role.key)
        print(f"organization={slug} entitled={entitled} workspaces_to_update={','.join(changes)}")
        if not apply or (entitled and not changes):
            return
        if await db.get(Capability, "requests") is None:
            db.add(
                Capability(
                    key="requests",
                    kind="module",
                    title="Заявки",
                    description="Обращения клиентов и передача в задачи",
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
        if entitled:
            await dual_write_user_modules(db, org)
        else:
            await put_override(db, org.id, "requests", value_json={"enabled": True})
        if "requests" not in await entitled_module_keys(db, org.id):
            raise SystemExit("Subscription does not allow requests")
        await audit.record(
            db,
            org_id=slug,
            action="requests.enable",
            entity_type="capability",
            entity_id="requests",
            meta={"workspaces": changes},
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--workspace", action="append", default=[])
    parser.add_argument("--apply", action="store_true", help="Write changes. Default is a dry run.")
    args = parser.parse_args()
    asyncio.run(provision(args.org, set(args.workspace), args.apply))
