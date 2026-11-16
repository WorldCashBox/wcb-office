"""One effective access calculation for authorization and both administration views."""
from datetime import UTC, datetime

from sqlalchemy import select

from app.models import Capability, OrganizationEntitlement, OrganizationSubscription
from app.tenant import _entitlement_enabled
from app.tenant_gates import RETIRED_MODULES, module_blocked_for_org

SOURCE_PRIORITY = {"offering": 1, "promotion": 2, "manual": 3, "override": 4}
ACCESS_SUB_STATUSES = frozenset({"active", "grace"})


def resolve_rows(rows, *, now, subscription_status=None, org_slug=None, org_status="active"):
    grouped = {}
    for ent, cap in rows:
        grouped.setdefault(ent.capability_key, []).append((ent, cap))
    result = []
    for key, candidates in sorted(grouped.items()):
        def expired(ent):
            until = ent.valid_until
            if until is None:
                return False
            return (until if until.tzinfo else until.replace(tzinfo=UTC)) <= now

        # An expired exception no longer overrides the underlying tariff.
        live = [(ent, cap) for ent, cap in candidates if not expired(ent)]
        ent, cap = max(live or candidates, key=lambda pair: (
            SOURCE_PRIORITY.get(pair[0].source, 0),
            str(getattr(pair[0], "created_at", "") or ""), str(getattr(pair[0], "id", "") or ""),
        ))
        enabled = _entitlement_enabled(ent, now=now)
        reason = "enabled" if enabled else "expired" if expired(ent) else "disabled"
        if cap.kind == "module":
            if key in RETIRED_MODULES or (org_slug is not None and module_blocked_for_org(key, org_slug)):
                enabled, reason = False, "organization_restricted"
            if subscription_status is not None and subscription_status not in ACCESS_SUB_STATUSES:
                enabled, reason = False, "subscription_inactive"
        if org_status != "active":
            enabled, reason = False, "organization_inactive"
        result.append({"capability_key": key, "kind": cap.kind, "title": cap.title,
                       "value_json": ent.value_json or {}, "source": ent.source,
                       "enabled": enabled, "valid_until": ent.valid_until, "reason": reason})
    return result


async def organization_access(db, org):
    subscription = (await db.execute(select(OrganizationSubscription).where(
        OrganizationSubscription.organization_id == org.id
    ).order_by(OrganizationSubscription.created_at.desc(), OrganizationSubscription.id.desc()))).scalars().first()
    rows = (await db.execute(select(OrganizationEntitlement, Capability).join(
        Capability, Capability.key == OrganizationEntitlement.capability_key
    ).where(OrganizationEntitlement.organization_id == org.id))).all()
    effective = resolve_rows(rows, now=datetime.now(UTC),
                             subscription_status=subscription.status if subscription else None,
                             org_slug=org.slug or "", org_status=org.status)
    return subscription, effective


def module_keys(effective):
    return {row["capability_key"] for row in effective if row["kind"] == "module" and row["enabled"]}
