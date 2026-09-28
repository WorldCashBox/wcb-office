from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import User
from app.roles import expand_allowed_roles, is_admin_user_role
from app.security import access_cookie_name, decode_token
from app.tenant import maybe_log_dual_read
from app.tenant_gates import modules_for_org

security = HTTPBearer(auto_error=False)

WCB_ORG_SLUG = "wcb"


def require_org_slug(user: User) -> str:
    """Return non-empty org slug from the user; never fall back to wcb."""
    slug = (user.org_id or "").strip()
    if not slug:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organization required",
        )
    return slug


def assert_wcb_org(user: User) -> str:
    """WCB-only routes: reject any other org."""
    slug = require_org_slug(user)
    if slug != WCB_ORG_SLUG:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="WCB organization only",
        )
    return slug


async def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    token = None
    if creds and creds.credentials:
        token = creds.credentials
    if not token:
        token = request.cookies.get(access_cookie_name())
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        payload = decode_token(token, expected_type="access")
    except ValueError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token") from None
    user_id = payload.get("sub")
    result = await db.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    await maybe_log_dual_read(db, user)
    return user


async def require_wcb_org_user(user: User = Depends(get_current_user)) -> User:
    """FastAPI dependency: authenticated user must be in org wcb."""
    assert_wcb_org(user)
    return user


def require_roles(*roles: str):
    async def _dep(user: User = Depends(get_current_user)) -> User:
        if user.role not in expand_allowed_roles(*roles):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Forbidden")
        return user

    return _dep


def require_modules(*module_ids: str):
    """User must have at least one of the listed modules (after org gates)."""

    async def _dep(user: User = Depends(get_current_user)) -> User:
        allowed = modules_for_org(
            user.modules if isinstance(user.modules, list) else [],
            org_id=user.org_id,
        )
        if not set(module_ids) & set(allowed):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Module access required: {', '.join(module_ids)}",
            )
        return user

    return _dep


def can_see_secrets(user: User) -> bool:
    """Logins/passwords in knowledge — admin/integrator only (managers see structure without credentials)."""
    return is_admin_user_role(user.role)
