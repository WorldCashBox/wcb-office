"""Maintenance domain validation; always re-evaluate membership and subscription."""
from types import SimpleNamespace

from fastapi import HTTPException
from sqlalchemy import select

from app.models import Organization, OrganizationMembership, User
from app.roles import legacy_role_from_membership
from app.routers.workspaces import current_workspace
from app.services.entitlements.materialize import entitled_module_keys, modules_for_membership

ROLE_DEPARTMENT = {"developer": "development", "engineer": "engineering", "manager": "managers", "marketer": "marketing", "intern": "development"}


async def member_context(db, org_id, user_id):
    row = (await db.execute(select(User, OrganizationMembership, Organization)
        .join(OrganizationMembership, OrganizationMembership.user_id == User.id)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .where(User.id == user_id, User.deleted_at.is_(None), Organization.slug == org_id,
               Organization.status == "active", OrganizationMembership.status == "active"))).one_or_none()
    if not row:
        return None
    user, membership, org = row
    modules = await modules_for_membership(db, entitled=await entitled_module_keys(db, org.id), slug=org_id,
        membership=membership, prev_modules=user.modules if user.org_id == org_id else [])
    return SimpleNamespace(id=user.id, name=user.name, email=user.email, org_id=org_id,
        role=legacy_role_from_membership(membership.role), modules=modules)


async def task_member(db, org_id, user_id, department=None):
    user = await member_context(db, org_id, user_id)
    if user is None or "board" not in user.modules:
        raise HTTPException(422, "У ответственного нет доступа к задачам этой организации")
    policy = await current_workspace(db, user)
    if not policy.allows("board", "write") and user.role not in ("admin", "integrator"):
        raise HTTPException(422, "У ответственного нет права работать с заявками")
    roles = {r.key for r in policy.roles}
    if department and not roles.intersection({"leader", "administrator"}) and user.role not in ("admin", "integrator"):
        if not any(ROLE_DEPARTMENT.get(r) == department for r in roles):
            raise HTTPException(422, "Ответственному нужен доступ к выбранному отделу")
    return user


async def validate_automation(db, access, payload, user):
    if not payload.auto_tasks:
        return
    if not payload.department or not payload.responsible_id:
        raise HTTPException(422, "Для автоматических заявок выберите отдел и ответственного")
    await task_member(db, access.org_id, payload.responsible_id, payload.department)
    await task_member(db, access.org_id, user.id)
