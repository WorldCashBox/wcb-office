"""Разграничение видимости между ролями/сферами (sales ↔ accounting)."""

from __future__ import annotations

from fastapi import HTTPException

from app.desk.deps import AuthContext
from app.desk.models import MembershipRole


ADMIN_ROLES = {MembershipRole.owner, MembershipRole.admin}


def is_admin(auth: AuthContext) -> bool:
    return auth.membership.role in ADMIN_ROLES


def require_admin(auth: AuthContext) -> None:
    if not is_admin(auth):
        raise HTTPException(403, "Раздел доступен только администратору")


def member_department(auth: AuthContext) -> str:
    dept = (getattr(auth.membership, "department", None) or "").strip()
    if dept:
        return dept
    role = auth.membership.role
    if role == MembershipRole.accountant:
        return "accounting"
    if role in (MembershipRole.sales, MembershipRole.operator):
        return "sales"
    return "general"


def visible_departments(auth: AuthContext) -> list[str] | None:
    """
    None = видит все сферы (owner/admin).
    Иначе — список department, которые можно видеть.
    """
    if is_admin(auth):
        return None
    dept = member_department(auth)
    # general — общие задачи; своя сфера — основная
    if dept == "accounting":
        return ["accounting", "general"]
    if dept == "sales":
        return ["sales", "general"]
    return [dept, "general"]


def can_see_department(auth: AuthContext, department: str | None) -> bool:
    allowed = visible_departments(auth)
    if allowed is None:
        return True
    d = (department or "general").strip() or "general"
    return d in allowed


def default_department_for_create(auth: AuthContext, requested: str | None) -> str:
    """Не-админ не может создавать задачи/сущности чужой сферы."""
    req = (requested or "").strip() or member_department(auth)
    if is_admin(auth):
        return req
    allowed = visible_departments(auth) or []
    if req in allowed:
        return req
    return member_department(auth)
