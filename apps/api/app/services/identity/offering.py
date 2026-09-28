"""Default signup offering bootstrap (Starter with tenant-safe sellable modules)."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import yaml
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import ROOT_DIR
from app.models import Capability, Offering, OfferingItem
from app.tenant_gates import WCB_ONLY_MODULES, module_blocked_for_org, modules_for_org

ENABLED = {"enabled": True}
STARTER_NAME = "Starter"


def _template_sellable_module_ids() -> list[str]:
    """Sellable ids from tenant template, minus modules without tenant isolation."""
    path = ROOT_DIR / "tenants" / "_template" / "modules.yaml"
    raw: list[str] = []
    if path.is_file():
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        for item in data.get("modules") or []:
            if (item.get("sku") or "") == "sellable" and item.get("id"):
                raw.append(str(item["id"]))
    if not raw:
        raw = ["sites"]
    # Never put dogfood-only modules on the public signup offering.
    return [m for m in raw if m not in WCB_ONLY_MODULES] or ["sites"]


async def _ensure_capabilities(db: AsyncSession, module_ids: list[str]) -> None:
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


async def _sync_offering_items(db: AsyncSession, offering: Offering, module_ids: list[str]) -> bool:
    """Make OfferingItem set exactly module_ids. Returns True if changed."""
    desired = list(dict.fromkeys(module_ids))
    await _ensure_capabilities(db, desired)
    existing = list(
        (
            await db.execute(select(OfferingItem).where(OfferingItem.offering_id == offering.id))
        )
        .scalars()
        .all()
    )
    have = {row.capability_key for row in existing}
    want = set(desired)
    if have == want:
        return False
    drop = have - want
    if drop:
        await db.execute(
            delete(OfferingItem).where(
                OfferingItem.offering_id == offering.id,
                OfferingItem.capability_key.in_(drop),
            )
        )
    for mid in desired:
        if mid not in have:
            db.add(
                OfferingItem(
                    id=str(uuid4()),
                    offering_id=offering.id,
                    capability_key=mid,
                    value_json=dict(ENABLED),
                )
            )
    await db.flush()
    return True


async def ensure_default_signup_offering(db: AsyncSession) -> Offering:
    """Return active default-signup offering; create/sync Starter to safe template."""
    desired = _template_sellable_module_ids()
    existing = (
        await db.execute(
            select(Offering).where(
                Offering.is_default_signup.is_(True),
                Offering.status == "active",
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        changed = await _sync_offering_items(db, existing, desired)
        # Always scrub leftovers on external orgs (cheap if already clean).
        await _strip_wcb_only_entitlements_from_external_orgs(db)
        if changed:
            await db.flush()
            # Push new sellable items (e.g. board) onto orgs already on this offering.
            await _rematerialize_orgs_on_offering(db, existing)
        return existing

    await _ensure_capabilities(db, desired)
    offering = Offering(
        id=str(uuid4()),
        name=STARTER_NAME,
        status="active",
        is_default_signup=True,
        description="Default signup offering (tenant-safe sellable modules)",
    )
    db.add(offering)
    await db.flush()
    await _sync_offering_items(db, offering, desired)
    await _strip_wcb_only_entitlements_from_external_orgs(db)
    return offering


async def _rematerialize_orgs_on_offering(db: AsyncSession, offering: Offering) -> None:
    """Re-apply offering entitlements + user.modules for every org subscribed to this offering."""
    from app.models import Organization, OrganizationSubscription
    from app.services.entitlements.materialize import put_subscription

    subs = list(
        (
            await db.execute(
                select(OrganizationSubscription).where(
                    OrganizationSubscription.offering_id == offering.id,
                    OrganizationSubscription.status == "active",
                )
            )
        )
        .scalars()
        .all()
    )
    for sub in subs:
        org = await db.get(Organization, sub.organization_id)
        if org is None or (org.slug or "").strip() == "wcb":
            continue
        await put_subscription(
            db,
            org.id,
            offering_id=offering.id,
            sub_status=sub.status or "active",
        )


async def _strip_wcb_only_entitlements_from_external_orgs(db: AsyncSession) -> None:
    """Remove dogfood module entitlements from every non-wcb org (offering + override).

    Pilot orgs in CONTENT_PILOT_ORGS may keep allowed modules (e.g. content).
    """
    from app.models import Organization, OrganizationEntitlement
    from app.services.entitlements.materialize import dual_write_user_modules

    orgs = list(
        (await db.execute(select(Organization).where(Organization.slug != "wcb"))).scalars().all()
    )
    for org in orgs:
        slug = (org.slug or "").strip()
        doomed = list(
            (
                await db.execute(
                    select(OrganizationEntitlement).where(
                        OrganizationEntitlement.organization_id == org.id,
                        OrganizationEntitlement.capability_key.in_(WCB_ONLY_MODULES),
                    )
                )
            )
            .scalars()
            .all()
        )
        doomed = [row for row in doomed if module_blocked_for_org(row.capability_key, slug)]
        if not doomed:
            continue
        for row in doomed:
            await db.delete(row)
        org.entitlements_version = int(org.entitlements_version or 0) + 1
        await db.flush()
        await dual_write_user_modules(db, org)
    await db.flush()


async def offering_module_keys(
    db: AsyncSession,
    offering: Offering,
    *,
    org_slug: str | None = None,
) -> list[str]:
    """Module keys from offering. When org_slug set, apply WCB-only gates."""
    rows = (
        await db.execute(select(OfferingItem).where(OfferingItem.offering_id == offering.id))
    ).scalars().all()
    keys: list[str] = []
    for row in rows:
        cap = await db.get(Capability, row.capability_key)
        if cap is not None and cap.kind == "module":
            keys.append(cap.key)
    if org_slug is None:
        # Signup/create without slug yet: never hand out dogfood modules.
        return [k for k in keys if k not in WCB_ONLY_MODULES]
    return modules_for_org(keys, org_id=org_slug)
