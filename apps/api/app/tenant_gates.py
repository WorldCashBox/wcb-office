"""Temporary gates until modules prove cross-tenant isolation.

Knowledge, Chat and several WCB ops modules still share global data or
credentials. External orgs must not receive them in JWT / User.modules until
tenant contracts land. Sites CMS, Tasks (board) and Content Hub (Pulse) are
excluded — they are tenant-scoped (Hub keys data by organization_id and
provisions its organization from the Office JWT org_id).

Whatever an admin grants in People for a non-gated module is honored.
"""

from __future__ import annotations

# Dogfood-only until Knowledge/Chat tenant contracts + cross-tenant E2E.
# board removed: Tasks is per-org (board-{orgId} / board-main for wcb).
# content removed: Hub is tenant-scoped; Office grant is the single source of truth.
WCB_ONLY_MODULES: frozenset[str] = frozenset(
    {
        "knowledge",
        "chat",
        "analytics",
        "mailings",
        "finance",
        "help",
    }
)

# Retired module ids — strip from JWT / grants / People UI forever.
# Legacy worldcashbox.ru/admin used `site`; Sites CMS is `sites` only.
RETIRED_MODULES: frozenset[str] = frozenset({"site"})


def module_blocked_for_org(module: str, org_id: str | None) -> bool:
    """True if this module must not appear on the given org."""
    mid = (module or "").strip()
    slug = (org_id or "").strip()
    if mid == "sbis-msa":
        return slug != "msa-auto"
    if not mid or mid not in WCB_ONLY_MODULES:
        return False
    if slug == "wcb":
        return False
    return True


def modules_for_org(modules: list[str] | None, *, org_id: str | None) -> list[str]:
    """Filter module ids for the active org. Empty org → no modules (fail-closed)."""
    raw = [
        m
        for m in (modules or [])
        if isinstance(m, str) and m.strip() and m.strip() not in RETIRED_MODULES
    ]
    slug = (org_id or "").strip()
    if not slug:
        return []
    return [m for m in raw if not module_blocked_for_org(m, slug)]
