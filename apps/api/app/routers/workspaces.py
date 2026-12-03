"""Persisted, tenant-scoped workspace presentation. Existing access grants remain authoritative."""
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_modules, require_org_slug, require_roles
from app.models import Organization, OrganizationMembership, OrgSetting, User
from app.security import create_tasks_workspace_token, create_access_token, decode_token, access_cookie_name
from app.services import audit
from app.workspace_policy import WorkspaceRole, default_workspace_roles, resolve_workspace_policy

router = APIRouter(prefix="/workspaces", tags=["workspaces"])
KEY = "workspace.configuration"


class Configuration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(default=0, ge=0)
    roles: list[WorkspaceRole] = Field(max_length=100)
    assignments: dict[str, list[str]] = Field(default_factory=dict)


async def configuration(db, slug):
    row = (await db.execute(select(OrgSetting).where(OrgSetting.org_id == slug, OrgSetting.key == KEY))).scalar_one_or_none()
    return row, Configuration.model_validate(row.value) if row else Configuration(roles=default_workspace_roles(slug))


async def member_ids(db, slug):
    return set((await db.execute(select(OrganizationMembership.user_id).join(
        Organization, Organization.id == OrganizationMembership.organization_id
    ).where(Organization.slug == slug, OrganizationMembership.status == "active"))).scalars().all())


def validate_configuration(config, slug, members):
    keys = [role.key for role in config.roles]
    if len(keys) != len(set(keys)) or any(role.organization != slug for role in config.roles):
        raise HTTPException(400, "Роли должны принадлежать организации и иметь разные ключи")
    for user_id, roles in config.assignments.items():
        if user_id not in members or not set(roles).issubset(keys):
            raise HTTPException(400, "Проверьте сотрудников и назначенные роли")


async def assign_user_workspaces(db, *, slug, user_id, roles, actor):
    """Save with the People transaction; never commit independently."""
    org = (await db.execute(select(Organization).where(Organization.slug == slug).with_for_update())).scalar_one_or_none()
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    row, config = await configuration(db, slug)
    if user_id not in await member_ids(db, slug) or not set(roles).issubset({r.key for r in config.roles}):
        raise HTTPException(400, "Проверьте сотрудника и рабочие места")
    config.assignments[user_id] = list(dict.fromkeys(roles))
    config.version += 1
    if row is None:
        row = OrgSetting(org_id=slug, key=KEY)
        db.add(row)
    row.value = config.model_dump(mode="json")
    row.updated_by = actor.id
    await audit.record(db, actor=actor, action="update", entity_type="workspace_assignment", entity_id=user_id, meta={"roles": roles})


@router.get("/configuration")
async def get_configuration(user: User = Depends(require_roles("admin")), db: AsyncSession = Depends(get_db)):
    slug = require_org_slug(user)
    _, config = await configuration(db, slug)
    members = await member_ids(db, slug)
    users = (await db.execute(select(User).where(User.id.in_(members), User.deleted_at.is_(None)).order_by(User.name))).scalars().all()
    return {"configuration": config, "people": [{"id": u.id, "name": u.name, "email": u.email} for u in users]}


@router.put("/configuration")
async def put_configuration(payload: Configuration, user: User = Depends(require_roles("admin")), db: AsyncSession = Depends(get_db)):
    slug = require_org_slug(user)
    # Serialize creation and updates using the existing organization row.
    org = (await db.execute(select(Organization).where(Organization.slug == slug).with_for_update())).scalar_one_or_none()
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    row, previous = await configuration(db, slug)
    if payload.version != previous.version:
        raise HTTPException(409, "Настройки уже изменились. Обновите страницу и повторите сохранение")
    validate_configuration(payload, slug, await member_ids(db, slug))
    payload.version += 1
    if row is None:
        row = OrgSetting(org_id=slug, key=KEY)
        db.add(row)
    row.value = payload.model_dump(mode="json")
    row.updated_by = user.id
    await db.flush()
    from app.services.entitlements.materialize import (
        dual_write_user_modules, entitled_module_keys, _membership_grant_keys, sync_membership_module_grants,
    )
    # Replace rights derived from old workspaces; retain separately granted modules.
    entitled = await entitled_module_keys(db, org.id)
    memberships = (await db.execute(select(OrganizationMembership).where(
        OrganizationMembership.organization_id == org.id,
        OrganizationMembership.status == "active",
    ))).scalars().all()
    def declared(config, user_id):
        keys = set(config.assignments.get(user_id, []))
        return {module for role in config.roles if role.key in keys
                for module in (entitled if role.full_access else role.permissions)}
    for membership in memberships:
        if membership.user_id not in payload.assignments:
            continue
        explicit = await _membership_grant_keys(db, membership.id)
        wanted = declared(payload, membership.user_id)
        if payload.assignments[membership.user_id]:
            wanted |= explicit - declared(previous, membership.user_id)
        await sync_membership_module_grants(db, membership.id, sorted(wanted))
    await dual_write_user_modules(db, org)
    await audit.record(db, actor=user, action="update", entity_type="workspace_configuration", meta={"version": payload.version})
    await db.commit()
    return payload


async def current_workspace(db, user):
    slug = require_org_slug(user)
    _, config = await configuration(db, slug)
    # Assignment is authoritative only while membership remains active.
    assigned = config.assignments.get(user.id, []) if user.id in await member_ids(db, slug) else []
    pref = (await db.execute(select(OrgSetting).where(OrgSetting.org_id == slug, OrgSetting.key == f"workspace.active.{user.id}"))).scalar_one_or_none()
    active = (pref.value or {}).get("role") if pref else None
    if active not in assigned:
        active = None
    return resolve_workspace_policy(organization=slug, catalog=config.roles, assigned=assigned,
                                    entitled_modules=set(user.modules or []), active_role=active)


@router.get("/current")
async def get_current_workspace(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await current_workspace(db, user)


async def tasks_workspace_role(db, user) -> str | None:
    policy = await current_workspace(db, user)
    if policy.active_role is None and user.role == "admin":
        return "administrator"  # администратор без назначенного рабочего места видит всё, как раньше
    return policy.active_role


async def tasks_workspace_token(db, user, department: str | None = None) -> tuple[str, str | None]:
    """Signed workspace context for Tasks plus the role it carries (also used for server-to-server calls)."""
    role = await tasks_workspace_role(db, user)
    return create_tasks_workspace_token(user.id, role, department), role


@router.get("/tasks-context")
async def tasks_context(request: Request, department: str | None = None, user: User = Depends(require_modules("board")), db: AsyncSession = Depends(get_db)):
    """Подписанное рабочее место для Tasks: по нему Tasks выбирает доску отдела и открывает «Итог»."""
    token, role = await tasks_workspace_token(db, user, department)
    # Refresh claims for the upstream without extending the caller's token lifetime.
    bearer = request.headers.get("authorization", "")
    raw = bearer[7:].strip() if bearer.lower().startswith("bearer ") else request.cookies.get(access_cookie_name())
    claims = decode_token(raw, expected_type="access")
    if not isinstance(claims.get("exp"), int):
        raise HTTPException(401, "Token expiry required")
    return {"token": token, "role": role,
            "access_token": create_access_token(user, sid=claims.get("sid"), expires_at=claims["exp"])}


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str


@router.put("/current")
async def select_workspace(payload: Selection, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    slug = require_org_slug(user)
    await db.execute(select(Organization).where(Organization.slug == slug).with_for_update())
    policy = await current_workspace(db, user)
    if payload.role not in {r.key for r in policy.roles}:
        raise HTTPException(403, "Это рабочее место вам не назначено")
    key = f"workspace.active.{user.id}"
    row = (await db.execute(select(OrgSetting).where(OrgSetting.org_id == slug, OrgSetting.key == key))).scalar_one_or_none()
    if row is None:
        row = OrgSetting(org_id=slug, key=key)
        db.add(row)
    row.value = {"role": payload.role}
    row.updated_by = user.id
    await db.commit()
    return await current_workspace(db, user)
