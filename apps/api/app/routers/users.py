from datetime import UTC, datetime
from secrets import token_urlsafe
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug, require_roles
from app.fio import apply_fio, format_fio
from app.models import Organization, OrganizationMembership, Session, User, UserRole
from app.roles import ASSIGNABLE_ROLES, is_admin_user_role
from app.schemas import UserOut
from app.security import hash_password
from app.services import audit as audit_svc
from app.workspace_policy import legacy_role_for_workspaces
from app.services.identity.invitations import create_invitation
from app.services.entitlements import materialize as mat_svc
from app.services.modules import load_modules
from app.tenant_gates import RETIRED_MODULES, modules_for_org
from app.user_out import user_out
from app.routers.workspaces import assign_user_workspaces, configuration as workspace_configuration

router = APIRouter(prefix="/users", tags=["users"])

ALLOWED_ROLES = ASSIGNABLE_ROLES
ALL_MODULE_IDS = frozenset(
    {"knowledge", "board", "content", "analytics", "mailings", "sites", "chat", "help", "deals", "clients", "requests"}
)
DIRECTORY_SKIP_EMAILS = frozenset({"admin@worldcashbox.ru"})

MODULE_LABELS = {
    "knowledge": "База",
    "analytics": "Аналитика",
    "mailings": "Рассылки",
    "board": "Задачи",
    "content": "Pulse",
    "sites": "Sites",
    "help": "WCB Help",
    "chat": "Чаты с сайта",
    "deals": "Сделки",
    "clients": "Клиенты",
    "requests": "Заявки",
    "products": "Товары",
    "sbis-msa": "Аналитика СБИС",
}


class DirectoryUserOut(BaseModel):
    id: str
    email: str
    name: str
    first_name: str = ""


class AssignableModuleOut(BaseModel):
    id: str
    label: str


class AssignableModulesOut(BaseModel):
    modules: list[AssignableModuleOut]


class UserCreateIn(BaseModel):
    workspace_roles: list[str] | None = Field(default=None, max_length=100)
    email: EmailStr
    last_name: str = Field(default="", max_length=100)
    first_name: str = Field(min_length=1, max_length=100)
    middle_name: str = Field(default="", max_length=100)
    phone: str = Field(default="", max_length=64)
    role: str = UserRole.MANAGER.value
    modules: list[str] = Field(default_factory=list)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    # Explicit organization administrator. Other levels follow from workspaces.
    admin: bool | None = None


class UserUpdateIn(BaseModel):
    workspace_roles: list[str] | None = Field(default=None, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    first_name: str | None = Field(default=None, max_length=100)
    middle_name: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=64)
    role: str | None = None
    modules: list[str] | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)
    admin: bool | None = None


class UserCreateOut(UserOut):
    temporary_password: str | None = None


def _known_module_ids() -> set[str]:
    try:
        return {m.id for m in load_modules()} | set(ALL_MODULE_IDS)
    except Exception:
        return set(ALL_MODULE_IDS)


def _validate_role(role: str) -> str:
    if role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail=f"Invalid role: {role}")
    return role


def _validate_modules(modules: list[str], *, org_id: str) -> list[str]:
    """Known ids + WCB-only gates (no plan check — use _validate_modules_for_plan)."""
    known = _known_module_ids()
    cleaned: list[str] = []
    for mid in modules:
        if mid in RETIRED_MODULES:
            continue
        if mid not in known:
            raise HTTPException(status_code=400, detail=f"Unknown module: {mid}")
        if mid not in cleaned:
            cleaned.append(mid)
    return modules_for_org(cleaned, org_id=org_id)


async def _org_by_slug(db: AsyncSession, slug: str) -> Organization | None:
    return (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none()


async def _plan_module_ids(db: AsyncSession, *, org_id: str) -> set[str]:
    """Module keys included in the active org plan (entitlements ∩ org gates)."""
    org = await _org_by_slug(db, org_id)
    if org is None:
        return set()
    entitled = await mat_svc.entitled_module_keys(db, org.id)
    return set(modules_for_org(sorted(entitled), org_id=org_id))


async def _validate_modules_for_plan(
    db: AsyncSession,
    modules: list[str],
    *,
    org_id: str,
) -> list[str]:
    """Reject modules outside the org plan; strip dogfood via modules_for_org."""
    known = _known_module_ids()
    plan = await _plan_module_ids(db, org_id=org_id)
    for mid in modules:
        if mid not in known:
            raise HTTPException(status_code=400, detail=f"Unknown module: {mid}")
        gated = modules_for_org([mid], org_id=org_id)
        if not gated:
            # Dogfood / blocked for this org — treat as unknown for external admins.
            raise HTTPException(
                status_code=400,
                detail=f"Модуль «{MODULE_LABELS.get(mid, mid)}» недоступен для этой организации",
            )
        if mid not in plan:
            raise HTTPException(
                status_code=400,
                detail=f"Модуль «{MODULE_LABELS.get(mid, mid)}» не входит в тариф организации",
            )
    return _validate_modules(modules, org_id=org_id)


async def _modules_from_workspaces(db: AsyncSession, *, org_id: str, roles: list[str]) -> list[str]:
    """Modules of the assigned workspaces, limited to the org plan."""
    _, config = await workspace_configuration(db, org_id)
    plan = await _plan_module_ids(db, org_id=org_id)
    from app.workspace_policy import resolve_workspace_policy
    return list(resolve_workspace_policy(organization=org_id, catalog=config.roles, assigned=roles,
                                         entitled_modules=plan).modules)


def _membership_role_for_user_role(user_role: str) -> str:
    if is_admin_user_role(user_role):
        return "admin"
    if user_role == "manager":
        return "manager"
    return "viewer"


async def _ensure_membership_and_grants(
    db: AsyncSession,
    *,
    user: User,
    org_slug: str,
    modules: list[str],
) -> None:
    org = await _org_by_slug(db, org_slug)
    if org is None:
        return
    membership = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == org.id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if membership is None:
        membership = OrganizationMembership(
            id=str(uuid4()),
            organization_id=org.id,
            user_id=user.id,
            role=_membership_role_for_user_role(user.role),
            status="active",
        )
        db.add(membership)
        await db.flush()
    else:
        # Keep owner; otherwise mirror People-page role.
        if membership.role != "owner":
            membership.role = _membership_role_for_user_role(user.role)
    await mat_svc.sync_membership_module_grants(db, membership.id, modules)


async def _role_from_workspaces(
    db: AsyncSession, *, org_id: str, keys: list[str], admin: bool
) -> str:
    """User.role implied by workspace keys; unknown keys are rejected."""
    _, config = await workspace_configuration(db, org_id)
    by_key = {role.key: role for role in config.roles}
    unique = list(dict.fromkeys(keys))
    if any(key not in by_key for key in unique):
        raise HTTPException(status_code=400, detail="Проверьте сотрудника и рабочие места")
    return legacy_role_for_workspaces([by_key[key] for key in unique], admin=admin)


async def _other_admin_exists(db: AsyncSession, *, org_id: str, user_id: str) -> bool:
    rows = (
        await db.execute(
            select(User.id).where(
                User.org_id == org_id,
                User.deleted_at.is_(None),
                User.id != user_id,
                User.role.in_(["admin", "integrator"]),
            )
        )
    ).first()
    return rows is not None


@router.get("/directory", response_model=list[DirectoryUserOut])
async def list_directory(
    current: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DirectoryUserOut]:
    """Каталог сотрудников для доски и других модулей (без админ-полей)."""
    org_id = require_org_slug(current)
    rows = (
        await db.execute(
            select(User)
            .where(User.deleted_at.is_(None), User.org_id == org_id)
            .order_by(User.name)
        )
    ).scalars().all()
    out: list[DirectoryUserOut] = []
    for u in rows:
        email = (u.email or "").strip().lower()
        if email in DIRECTORY_SKIP_EMAILS:
            continue
        if email.startswith("bot-") or email.startswith("bot@"):
            continue
        first = (u.first_name or "").strip()
        display = first or (u.name or "").strip() or email
        out.append(
            DirectoryUserOut(
                id=u.id,
                email=email,
                name=display,
                first_name=first,
            )
        )
    return out


@router.get("/assignable-modules", response_model=AssignableModulesOut)
async def assignable_modules(
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AssignableModulesOut:
    """Modules the admin may grant on the People page (= org plan ∩ gates)."""
    org_id = require_org_slug(current)
    plan = sorted(await _plan_module_ids(db, org_id=org_id))
    return AssignableModulesOut(
        modules=[
            AssignableModuleOut(id=mid, label=MODULE_LABELS.get(mid, mid)) for mid in plan
        ]
    )


@router.get("", response_model=list[UserOut])
async def list_users(
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[UserOut]:
    org_id = require_org_slug(current)
    rows = (
        await db.execute(
            select(User)
            .where(User.deleted_at.is_(None), User.org_id == org_id)
            .order_by(User.name)
        )
    ).scalars().all()
    return [user_out(u) for u in rows]


@router.post("", response_model=UserCreateOut, status_code=status.HTTP_201_CREATED)
async def create_user(
    payload: UserCreateIn,
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> UserCreateOut:
    org_id = require_org_slug(current)
    email = payload.email.lower().strip()
    existing = (
        await db.execute(select(User).where(User.email == email, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if existing:
        org = await _org_by_slug(db, org_id)
        member = None
        if org is not None:
            member = (
                await db.execute(
                    select(OrganizationMembership).where(
                        OrganizationMembership.organization_id == org.id,
                        OrganizationMembership.user_id == existing.id,
                        OrganizationMembership.status == "active",
                    )
                )
            ).scalar_one_or_none()
        if org is None or member is not None or existing.org_id == org_id:
            raise HTTPException(status_code=409, detail="Этот сотрудник уже есть в вашей организации")
        # Account lives in another organization: never attach it without the
        # owner's consent — send an invitation they accept with their own login.
        invite = await create_invitation(
            db,
            org=org,
            inviter=current,
            email=email,
            role=_membership_role_for_user_role(
                await _role_from_workspaces(
                    db, org_id=org_id, keys=payload.workspace_roles, admin=bool(payload.admin)
                )
                if payload.workspace_roles
                else ("admin" if payload.admin else _validate_role(payload.role))
            ),
        )
        await audit_svc.record(
            db,
            action="invite_create",
            actor=current,
            entity_type="invitation",
            entity_id=invite.id,
            meta={"email": invite.email_normalized, "role": invite.role, "via": "people_create"},
        )
        await db.commit()
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={"invited": True, "email": invite.email_normalized},
        )

    temp_password: str | None = None
    password = payload.password
    if not password:
        temp_password = token_urlsafe(12)
        password = temp_password

    last_name = payload.last_name.strip()
    first_name = payload.first_name.strip()
    middle_name = payload.middle_name.strip()
    if not first_name:
        raise HTTPException(status_code=400, detail="Имя не может быть пустым")
    modules = await _validate_modules_for_plan(db, payload.modules, org_id=org_id)
    role = _validate_role(payload.role)
    if payload.workspace_roles:
        role = await _role_from_workspaces(
            db, org_id=org_id, keys=payload.workspace_roles, admin=bool(payload.admin)
        )
    elif payload.admin:
        role = "admin"
    user = User(
        email=email,
        last_name=last_name,
        first_name=first_name,
        middle_name=middle_name,
        name=format_fio(last_name, first_name, middle_name),
        phone=payload.phone.strip(),
        role=role,
        modules=modules,
        password_hash=hash_password(password),
        org_id=org_id,
    )
    db.add(user)
    await db.flush()
    await _ensure_membership_and_grants(db, user=user, org_slug=org_id, modules=modules)
    if payload.workspace_roles is not None:
        await assign_user_workspaces(db, slug=org_id, user_id=user.id, roles=payload.workspace_roles, actor=current)
        user.modules = await _modules_from_workspaces(db, org_id=org_id, roles=payload.workspace_roles)
        await _ensure_membership_and_grants(db, user=user, org_slug=org_id, modules=list(user.modules))
    await audit_svc.record(
        db,
        action="create",
        actor=current,
        entity_type="user",
        entity_id=user.id,
        meta={
            "email": user.email,
            "role": user.role,
            "modules": user.modules,
            "generated_password": bool(temp_password),
        },
    )
    await db.commit()
    await db.refresh(user)
    base = user_out(user).model_dump()
    return UserCreateOut(**base, temporary_password=temp_password)


async def _user_in_org(db: AsyncSession, user_id: str, org_id: str) -> User | None:
    return (
        await db.execute(
            select(User).where(
                User.id == user_id,
                User.deleted_at.is_(None),
                User.org_id == org_id,
            )
        )
    ).scalar_one_or_none()


@router.patch("/{user_id}", response_model=UserOut)
async def update_user(
    user_id: str,
    payload: UserUpdateIn,
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    org_id = require_org_slug(current)
    user = await _user_in_org(db, user_id, org_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if payload.last_name is not None or payload.first_name is not None or payload.middle_name is not None:
        next_first = payload.first_name if payload.first_name is not None else user.first_name
        if not (next_first or "").strip():
            raise HTTPException(status_code=400, detail="Имя не может быть пустым")
        apply_fio(
            user,
            last_name=payload.last_name,
            first_name=payload.first_name,
            middle_name=payload.middle_name,
        )
    if payload.phone is not None:
        user.phone = payload.phone.strip()
    if payload.role is not None:
        if user.id == current.id and not is_admin_user_role(payload.role):
            raise HTTPException(status_code=400, detail="Cannot demote yourself")
        user.role = _validate_role(payload.role)
    if user.role != "integrator" and (payload.workspace_roles is not None or payload.admin is not None):
        _, config = await workspace_configuration(db, org_id)
        current_keys = config.assignments.get(user.id, [])
        next_keys = (
            list(dict.fromkeys(payload.workspace_roles))
            if payload.workspace_roles is not None
            else current_keys
        )
        was_admin = is_admin_user_role(user.role)
        want_admin = payload.admin if payload.admin is not None else was_admin
        # Unchanged places and an unchanged admin switch never touch the stored role.
        if set(next_keys) != set(current_keys) or want_admin != was_admin:
            role = await _role_from_workspaces(db, org_id=org_id, keys=next_keys, admin=want_admin)
            if role != user.role:
                if user.id == current.id and not is_admin_user_role(role):
                    raise HTTPException(status_code=400, detail="Нельзя снять права администратора у себя")
                if was_admin and not is_admin_user_role(role) and not await _other_admin_exists(
                    db, org_id=org_id, user_id=user.id
                ):
                    raise HTTPException(status_code=400, detail="В организации должен остаться хотя бы один администратор")
                user.role = role
    if payload.modules is not None:
        user.modules = await _validate_modules_for_plan(db, payload.modules, org_id=org_id)
    password_changed = payload.password is not None
    if password_changed:
        user.password_hash = hash_password(payload.password)

    await _ensure_membership_and_grants(
        db, user=user, org_slug=org_id, modules=list(user.modules or [])
    )
    if payload.workspace_roles is not None:
        await assign_user_workspaces(db, slug=org_id, user_id=user.id, roles=payload.workspace_roles, actor=current)
        user.modules = await _modules_from_workspaces(db, org_id=org_id, roles=payload.workspace_roles)
        await _ensure_membership_and_grants(db, user=user, org_slug=org_id, modules=list(user.modules))

    await audit_svc.record(
        db,
        action="update",
        actor=current,
        entity_type="user",
        entity_id=user.id,
        meta={
            "email": user.email,
            "role": user.role,
            "modules": user.modules,
            "phone": user.phone,
            "password_changed": password_changed,
        },
    )
    await db.commit()
    await db.refresh(user)
    return user_out(user)


@router.post("/{user_id}/reset-password", response_model=UserCreateOut)
async def reset_password(
    user_id: str,
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> UserCreateOut:
    org_id = require_org_slug(current)
    user = await _user_in_org(db, user_id, org_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    temp = token_urlsafe(12)
    user.password_hash = hash_password(temp)
    await audit_svc.record(
        db,
        action="reset_password",
        actor=current,
        entity_type="user",
        entity_id=user.id,
        meta={"email": user.email},
    )
    await db.commit()
    await db.refresh(user)
    base = user_out(user).model_dump()
    return UserCreateOut(**base, temporary_password=temp)


@router.delete("/{user_id}")
async def delete_user(
    user_id: str,
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if user_id == current.id:
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    org_id = require_org_slug(current)
    user = await _user_in_org(db, user_id, org_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    now = datetime.now(UTC)
    user.deleted_at = now
    # Удалённый не должен оставаться участником организации и держать сессии.
    org = await _org_by_slug(db, org_id)
    if org is not None:
        memberships = (
            await db.execute(
                select(OrganizationMembership).where(
                    OrganizationMembership.organization_id == org.id,
                    OrganizationMembership.user_id == user.id,
                    OrganizationMembership.status == "active",
                )
            )
        ).scalars().all()
        for membership in memberships:
            membership.status = "revoked"
            membership.revoked_at = now
    sessions = (
        await db.execute(
            select(Session).where(Session.user_id == user.id, Session.status == "active")
        )
    ).scalars().all()
    for sess in sessions:
        sess.status = "revoked"
        sess.revoked_at = now
        sess.revoke_reason = "account deleted"
    await audit_svc.record(
        db,
        action="delete",
        actor=current,
        entity_type="user",
        entity_id=user.id,
        meta={"email": user.email},
    )
    await db.commit()
    return {"ok": True}
