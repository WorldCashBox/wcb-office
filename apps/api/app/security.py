from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

from jose import JWTError, jwt
from passlib.context import CryptContext

from app.config import settings
from app.tenant_gates import modules_for_org

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
ALGORITHM = "HS256"

ACCESS_COOKIE = "wcb_access"
REFRESH_COOKIE = "wcb_refresh"
DEMO_ACCESS_COOKIE = "wcb_demo_access"
DEMO_REFRESH_COOKIE = "wcb_demo_refresh"


def access_cookie_name() -> str:
    """Demo uses distinct names so prod SSO Domain=.worldcashbox.ru does not collide."""
    return DEMO_ACCESS_COOKIE if settings.demo_mode else ACCESS_COOKIE


def refresh_cookie_name() -> str:
    return DEMO_REFRESH_COOKIE if settings.demo_mode else REFRESH_COOKIE


def hash_password(plain: str) -> str:
    return pwd_context.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def _base_claims(user: Any, token_type: str, minutes: int | None = None, days: int | None = None) -> dict[str, Any]:
    now = datetime.now(UTC)
    if days is not None:
        exp = now + timedelta(days=days)
    else:
        exp = now + timedelta(minutes=minutes or settings.access_token_expire_minutes)
    raw_modules = user.modules if isinstance(user.modules, list) else []
    modules = modules_for_org(raw_modules, org_id=getattr(user, "org_id", None))
    # Auth contract: claim `name` is given name for chrome; full FIO stays on User.name in DB/API.
    given = (getattr(user, "first_name", None) or "").strip() or (user.name or "")
    return {
        "sub": user.id,
        "email": user.email,
        "name": given,
        "role": user.role,
        "org_id": user.org_id,
        "modules": modules,
        "iss": settings.issuer,
        "aud": settings.audiences,
        "type": token_type,
        "iat": int(now.timestamp()),
        "exp": exp,
        "jti": str(uuid4()),
    }


def create_access_token(user: Any, *, sid: str | None = None, expires_at: int | None = None) -> str:
    claims = _base_claims(user, "access", minutes=settings.access_token_expire_minutes)
    if expires_at is not None:
        claims["exp"] = min(int(claims["exp"].timestamp()), expires_at)
    if sid:
        claims["sid"] = sid
    return jwt.encode(
        claims,
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )


TASKS_WORKSPACE_AUDIENCE = "tasks-workspace"
TASKS_DEPARTMENTS = ("all", "development", "engineering", "managers", "marketing")
TASKS_OVERSEER_ROLES = ("leader", "administrator")


def create_tasks_workspace_token(user_id: str, role: str | None, department: str | None) -> str:
    """Короткоживущий подписанный контекст рабочего места для Tasks (отдел и права читает Tasks)."""
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "sub": user_id,
            "aud": TASKS_WORKSPACE_AUDIENCE,
            "role": role,
            "department": department if role in TASKS_OVERSEER_ROLES and department in TASKS_DEPARTMENTS else None,
            "iat": int(now.timestamp()),
            "exp": now + timedelta(seconds=60),
        },
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )


def create_refresh_token(user: Any) -> str:
    return jwt.encode(
        _base_claims(user, "refresh", days=settings.refresh_token_expire_days),
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )


def decode_token(token: str, *, expected_type: str | None = None) -> dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            settings.office_jwt_secret,
            algorithms=[ALGORITHM],
            audience=settings.audiences[0],
            options={"verify_aud": False},
        )
    except JWTError as exc:
        raise ValueError("Invalid token") from exc
    if expected_type and payload.get("type") != expected_type:
        raise ValueError("Invalid token type")
    aud = payload.get("aud")
    if isinstance(aud, str):
        aud = [aud]
    if not aud or not set(aud) & set(settings.audiences):
        raise ValueError("Invalid audience")
    return payload


def cookie_kwargs() -> dict:
    kw: dict = {
        "httponly": True,
        "secure": settings.cookie_secure,
        "samesite": "lax",
        "path": "/",
    }
    if settings.cookie_domain:
        kw["domain"] = settings.cookie_domain
    return kw
