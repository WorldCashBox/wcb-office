"""Temporary gates until modules prove cross-tenant isolation.

Tasks (board), Content Hub, Knowledge, Chat and several WCB ops modules still
share global data or credentials. External orgs must not receive them in JWT /
User.modules until tenant contracts land. Sites CMS is excluded (has isolation tests).
"""

from __future__ import annotations

# Dogfood-only until Tasks/Hub/Knowledge tenant contracts + cross-tenant E2E.
WCB_ONLY_MODULES: frozenset[str] = frozenset(
    {
        "board",
        "content",
        "knowledge",
        "chat",
        "analytics",
        "mailings",
        "site",
        "finance",
    }
)


def modules_for_org(modules: list[str] | None, *, org_id: str | None) -> list[str]:
    """Filter module ids for the active org. Empty org → no modules (fail-closed)."""
    raw = [m for m in (modules or []) if isinstance(m, str) and m.strip()]
    slug = (org_id or "").strip()
    if not slug:
        return []
    if slug == "wcb":
        return list(raw)
    return [m for m in raw if m not in WCB_ONLY_MODULES]
