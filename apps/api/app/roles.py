"""Org / user role helpers.

`integrator` has the same access as `admin`, but is not assignable via UI/API
until invite-code flow is wired. Provision / ops scripts set it directly.
"""

from __future__ import annotations

ASSIGNABLE_ROLES = frozenset({"admin", "manager", "viewer"})
KNOWN_USER_ROLES = frozenset({"admin", "manager", "viewer", "integrator"})
ORG_ADMIN_MEMBERSHIP_ROLES = frozenset({"owner", "admin", "integrator"})
ADMIN_EQUIVALENT_USER_ROLES = frozenset({"admin", "integrator"})


def is_admin_user_role(role: str | None) -> bool:
    return (role or "") in ADMIN_EQUIVALENT_USER_ROLES


def is_org_admin_membership(role: str | None) -> bool:
    return (role or "") in ORG_ADMIN_MEMBERSHIP_ROLES


def expand_allowed_roles(*roles: str) -> set[str]:
    allowed = set(roles)
    if "admin" in allowed:
        allowed |= ADMIN_EQUIVALENT_USER_ROLES
    return allowed


def legacy_role_from_membership(membership_role: str) -> str:
    if membership_role in ("owner", "admin"):
        return "admin"
    if membership_role == "integrator":
        return "integrator"
    if membership_role == "manager":
        return "manager"
    return "viewer"
