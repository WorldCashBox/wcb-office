"""Default signup offering bootstrap (Starter with sellable modules)."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import yaml
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import ROOT_DIR
from app.models import Capability, Offering, OfferingItem

ENABLED = {"enabled": True}
STARTER_NAME = "Starter"


def _template_sellable_module_ids() -> list[str]:
    path = ROOT_DIR / "tenants" / "_template" / "modules.yaml"
    if not path.is_file():
        return ["board", "content", "sites"]
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    out: list[str] = []
    for item in data.get("modules") or []:
        if (item.get("sku") or "") == "sellable" and item.get("id"):
            out.append(str(item["id"]))
    return out or ["board", "content", "sites"]


async def ensure_default_signup_offering(db: AsyncSession) -> Offering:
    """Return active default-signup offering; create Starter if missing."""
    existing = (
        await db.execute(
            select(Offering).where(
                Offering.is_default_signup.is_(True),
                Offering.status == "active",
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return existing

    module_ids = _template_sellable_module_ids()
    for mid in module_ids:
        cap = await db.get(Capability, mid)
        if cap is None:
            db.add(
                Capability(
                    key=mid,
                    kind="module",
                    title=mid,
                    description="",
                    meta={},
                )
            )
    await db.flush()

    offering = Offering(
        id=str(uuid4()),
        name=STARTER_NAME,
        status="active",
        is_default_signup=True,
        description="Default signup offering (sellable modules)",
    )
    db.add(offering)
    await db.flush()
    for mid in module_ids:
        db.add(
            OfferingItem(
                id=str(uuid4()),
                offering_id=offering.id,
                capability_key=mid,
                value_json=dict(ENABLED),
            )
        )
    await db.flush()
    return offering


async def offering_module_keys(db: AsyncSession, offering: Offering) -> list[str]:
    rows = (
        await db.execute(select(OfferingItem).where(OfferingItem.offering_id == offering.id))
    ).scalars().all()
    keys: list[str] = []
    for row in rows:
        cap = await db.get(Capability, row.capability_key)
        if cap is not None and cap.kind == "module":
            keys.append(cap.key)
    return keys
