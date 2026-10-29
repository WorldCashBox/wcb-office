"""Temporary gates until modules prove cross-tenant isolation.

Content Hub, Knowledge, Chat and several WCB ops modules still share global
data or credentials. External orgs must not receive them in JWT / User.modules
until tenant contracts land. Sites CMS and Tasks (board) are excluded — they
have isolation tests / per-org boards.

Exception: Content Hub pilot orgs in CONTENT_PILOT_ORGS may receive `content`
while Max/TG user sessions remain global (ops restores WCB session after demos).
"""

from __future__ import annotations

# Dogfood-only until Hub/Knowledge tenant contracts + cross-tenant E2E.
# board removed: Tasks is per-org (board-{orgId} / board-main for wcb).
WCB_ONLY_MODULES: frozenset[str] = frozenset(
    {
        "content",
        "knowledge",
        "chat",
        "analytics",
        "mailings",
        "finance",
    }
)

# Closed beta: Content Hub design partners (slug == organizations.slug / JWT org_id).
CONTENT_PILOT_ORGS: frozenset[str] = frozenset({"msa-auto", "org"})

# Modules that pilot orgs may keep despite being in WCB_ONLY_MODULES.
_PILOT_ALLOWED_MODULES: frozenset[str] = frozenset({"content"})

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
    if mid in _PILOT_ALLOWED_MODULES and slug in CONTENT_PILOT_ORGS:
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
