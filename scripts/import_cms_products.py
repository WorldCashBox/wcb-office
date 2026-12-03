"""Import an active product inventory exported from the Sites product list endpoint."""

import argparse
import asyncio
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, TypeAdapter
from sqlalchemy import select, text

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.database import SessionLocal  # noqa: E402
from app.models import Organization, Product  # noqa: E402


class ProductPayload(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    sbisId: int | str | None = None
    variantLabel: str | None = Field(default=None, max_length=120)


class Revision(BaseModel):
    number: int = Field(ge=1)
    payload: ProductPayload


class Entry(BaseModel):
    id: UUID
    site_key: str
    content_type: str
    schema_version: int
    entry_key: str = Field(min_length=1, max_length=255)
    current_revision: Revision


def load_inventory(path: Path, site: str) -> dict[str, dict]:
    raw = sys.stdin.buffer.read() if path == Path("-") else path.read_bytes()
    entries = TypeAdapter(list[Entry]).validate_json(raw)
    inventory = {}
    for entry in entries:
        if (entry.site_key, entry.content_type, entry.schema_version) != (
            site,
            "product",
            1,
        ):
            raise ValueError("Unexpected site or product schema in export")
        source_id = str(entry.id)
        if source_id in inventory:
            raise ValueError("Duplicate CMS entry in export")
        product = entry.current_revision.payload
        sbis_id = str(product.sbisId) if product.sbisId is not None else None
        if sbis_id and len(sbis_id) > 128:
            raise ValueError("SBIS reference is too long")
        if not product.name.strip():
            raise ValueError("Product name is blank")
        inventory[source_id] = {
            "source_revision": entry.current_revision.number,
            "code": entry.entry_key,
            "name": product.name,
            "sbis_id": sbis_id,
            "variant": product.variantLabel,
        }
    return inventory


async def run(
    org: str, site: str, inventory: dict[str, dict], apply: bool, archive_missing: bool
):
    counts = dict(new=0, updated=0, unchanged=0, stale=0, missing=0, archived=0)
    async with SessionLocal.begin() as db:
        if not await db.scalar(
            select(Organization.id).where(
                Organization.slug == org, Organization.status == "active"
            )
        ):
            raise ValueError("Unknown or inactive organization")
        if apply:
            await db.execute(
                text("SELECT pg_advisory_xact_lock(hashtext(:key))"),
                {"key": f"products:{org}:{site}"},
            )
        rows = (
            await db.scalars(
                select(Product).where(
                    Product.org_id == org, Product.source_site == site
                )
            )
        ).all()
        existing = {row.source_id: row for row in rows}
        for source_id, values in inventory.items():
            row = existing.pop(source_id, None)
            if row is None:
                counts["new"] += 1
                if apply:
                    db.add(
                        Product(
                            id=str(uuid4()),
                            org_id=org,
                            source_site=site,
                            source_id=source_id,
                            **values,
                        )
                    )
            elif values["source_revision"] < row.source_revision:
                counts["stale"] += 1
            elif row.archived_at is not None or any(
                getattr(row, field) != value for field, value in values.items()
            ):
                counts["updated"] += 1
                if apply:
                    for field, value in values.items():
                        setattr(row, field, value)
                    row.archived_at = None
            else:
                counts["unchanged"] += 1
        if counts["stale"] and archive_missing:
            raise ValueError("A stale export cannot archive missing products")
        for row in existing.values():
            if row.archived_at is None:
                counts["missing"] += 1
                if archive_missing:
                    counts["archived"] += 1
                    if apply:
                        row.archived_at = datetime.now(UTC)
    print(json.dumps({"applied": apply, **counts}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--org", required=True)
    parser.add_argument("--site", required=True)
    parser.add_argument(
        "--input", type=Path, required=True, help="Sites JSON export, or - for stdin."
    )
    parser.add_argument(
        "--apply", action="store_true", help="Write changes. Default is a dry run."
    )
    parser.add_argument(
        "--archive-missing",
        action="store_true",
        help="Archive entries absent from a complete inventory.",
    )
    options = parser.parse_args()
    try:
        inventory = load_inventory(options.input, options.site)
        if not inventory:
            raise ValueError("Empty inventory")
        asyncio.run(
            run(
                options.org,
                options.site,
                inventory,
                options.apply,
                options.archive_missing,
            )
        )
    except ValueError as exc:
        error = (
            exc.errors(include_input=False, include_context=False)
            if hasattr(exc, "errors")
            else str(exc)
        )
        parser.exit(2, f"{error}\n")
