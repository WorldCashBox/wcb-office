from datetime import UTC, datetime
from secrets import token_urlsafe

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug, require_roles
from app.models import User, UserRole
from app.fio import apply_fio, format_fio
from app.roles import ASSIGNABLE_ROLES, is_admin_user_role
from app.schemas import UserOut
from app.security import hash_password
from app.services import audit as audit_svc
from app.services.modules import load_modules
from app.tenant_gates import modules_for_org
from app.user_out import user_out

router = APIRouter(prefix="/users", tags=["users"])

ALLOWED_ROLES = ASSIGNABLE_ROLES
ALL_MODULE_IDS = frozenset(
    {"knowledge", "board", "content", "analytics", "mailings", "site", "sites", "chat", "deals"}
)
DIRECTORY_SKIP_EMAILS = frozenset({"admin@worldcashbox.ru"})


class DirectoryUserOut(BaseModel):
    id: str
    email: str
    name: str
    first_name: str = ""


class UserCreateIn(BaseModel):
    email: EmailStr
    last_name: str = Field(default="", max_length=100)
    first_name: str = Field(min_length=1, max_length=100)
    middle_name: str = Field(default="", max_length=100)
    phone: str = Field(default="", max_length=64)
    phone_ext: str = Field(default="", max_length=32)
    role: str = UserRole.MANAGER.value
    modules: list[str] = Field(default_factory=lambda: ["knowledge"])
    password: str | None = Field(default=None, min_length=8, max_length=128)


class UserUpdateIn(BaseModel):
    last_name: str | None = Field(default=None, max_length=100)
    first_name: str | None = Field(default=None, max_length=100)
    middle_name: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=64)
    phone_ext: str | None = Field(default=None, max_length=32)
    role: str | None = None
    modules: list[str] | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)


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
    known = _known_module_ids()
    cleaned: list[str] = []
    for mid in modules:
        if mid not in known:
            raise HTTPException(status_code=400, detail=f"Unknown module: {mid}")
        if mid not in cleaned:
            cleaned.append(mid)
    # External orgs cannot grant dogfood-only modules into User.modules.
    return modules_for_org(cleaned, org_id=org_id)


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
    return [UserOut.model_validate(u) for u in rows]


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
        raise HTTPException(status_code=409, detail="User with this email already exists")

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
    user = User(
        email=email,
        last_name=last_name,
        first_name=first_name,
        middle_name=middle_name,
        name=format_fio(last_name, first_name, middle_name),
        phone=payload.phone.strip(),
        phone_ext=payload.phone_ext.strip(),
        role=_validate_role(payload.role),
        modules=_validate_modules(payload.modules, org_id=org_id),
        password_hash=hash_password(password),
        org_id=org_id,
    )
    db.add(user)
    await db.flush()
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
    if payload.phone_ext is not None:
        user.phone_ext = payload.phone_ext.strip()
    if payload.role is not None:
        if user.id == current.id and not is_admin_user_role(payload.role):
            raise HTTPException(status_code=400, detail="Cannot demote yourself")
        user.role = _validate_role(payload.role)
    if payload.modules is not None:
        user.modules = _validate_modules(payload.modules, org_id=org_id)
    password_changed = payload.password is not None
    if password_changed:
        user.password_hash = hash_password(payload.password)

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
            "phone_ext": user.phone_ext,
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
    base = UserOut.model_validate(user).model_dump()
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
    user.deleted_at = datetime.now(UTC)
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
