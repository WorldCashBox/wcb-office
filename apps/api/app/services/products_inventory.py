"""Reconcile the Office catalog projection with a complete Sites inventory."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

from pydantic import AnyHttpUrl, BaseModel, Field, TypeAdapter
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Organization, Product, ProductPlacement


async def lock_inventory(db: AsyncSession, org: str, site: str) -> None:
    await db.execute(
        text("SELECT pg_advisory_xact_lock(hashtext(:key))"),
        {"key": f"products:{org}:{site}"},
    )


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
    image_url: AnyHttpUrl | None = None


def load_inventory(raw: bytes, site: str) -> dict[str, dict]:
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
        # A legacy exporter omits the field. An explicit null clears the photo.
        if "image_url" in entry.model_fields_set:
            image_url = str(entry.image_url) if entry.image_url else None
            if image_url is not None and len(image_url) > 2048:
                raise ValueError("Product image URL is too long")
            inventory[source_id]["image_url"] = image_url
    return inventory


async def reconcile_inventory(
    db: AsyncSession,
    org: str,
    site: str,
    inventory: dict[str, dict],
    *,
    apply: bool,
    archive_missing: bool,
) -> dict[str, int]:
    counts = dict(new=0, updated=0, unchanged=0, stale=0, missing=0, archived=0)
    if not site or not site.strip():
        raise ValueError("A Sites inventory requires a site key")
    if not await db.scalar(
        select(Organization.id).where(
            Organization.slug == org, Organization.status == "active"
        )
    ):
        raise ValueError("Unknown or inactive organization")
    rows = (
        await db.scalars(
            select(Product).where(Product.org_id == org, Product.source_site == site)
        )
    ).all()
    existing = {row.source_id: row for row in rows}
    placements = (await db.scalars(select(ProductPlacement).where(
        ProductPlacement.org_id == org, ProductPlacement.site_key == site
    ))).all()
    bound = {p.entry_id: "product:" + p.card_key for p in placements}
    reserved = {"product:" + p.card_key for p in placements}
    # A Sites write may have succeeded before Office received the response.
    # Never turn such a draft into a second product during the next refresh.
    draft_keys = {v["code"].removeprefix("product:office-") for v in inventory.values()
                  if v["code"].startswith("product:office-")}
    if draft_keys:
        local_ids = await db.scalars(select(Product.id).where(
            Product.org_id == org, Product.source_site.is_(None), Product.id.in_(draft_keys)))
        reserved.update("product:office-" + pid for pid in local_ids)
    for source_id, values in inventory.items():
        if source_id in bound:
            if values["code"] != bound[source_id] or source_id in existing:
                raise ValueError("Placement source conflict")
            continue
        if values["code"] in reserved:
            if source_id not in existing and values["code"].startswith("product:office-"):
                counts["unresolved"] = counts.get("unresolved", 0) + 1
                continue
            raise ValueError("Placement entry identity changed")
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
    return counts
