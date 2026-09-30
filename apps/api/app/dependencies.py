from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import Organization, OrganizationMembership, User
from app.roles import expand_allowed_roles, is_admin_user_role
from app.security import access_cookie_name, decode_token
from app.sessions import load_active_session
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


async def _enforce_access_session(
    db: AsyncSession,
    *,
    user: User,
    payload: dict,
) -> None:
    """When AUTH_ENFORCE_ACCESS_SESSION is on, bind access JWT to active Session.

    Rollout contract (documented in auth-contract.md):
    - AUTH_SERVER_SESSIONS=false → no sid check (JWT-only / legacy refresh).
    - AUTH_ENFORCE_ACCESS_SESSION=false → issuance may include sid, but consumers
      still accept access until flag flip (this lane default).
    - enforce on + token has sid → sid must match active Session for this user,
      with matching org membership; revoked/expired/mismatched → 401.
    - enforce on + sid-less token → allowed only while AUTH_ALLOW_SIDLESS_ACCESS
      is true (migration grace); otherwise 401.
    """
    if not settings.auth_server_sessions or not settings.auth_enforce_access_session:
        return

    sid = payload.get("sid")
    if not isinstance(sid, str) or not sid.strip():
        if settings.auth_allow_sidless_access:
            return
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session required",
        )

    session = await load_active_session(db, sid.strip(), user_id=user.id)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session revoked",
        )

    slug = (user.org_id or "").strip()
    org = (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none() if slug else None
    if org is None or org.status != "active" or org.id != session.organization_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session organization mismatch",
        )

    membership = await db.get(OrganizationMembership, session.membership_id)
    if (
        membership is None
        or membership.status != "active"
        or membership.user_id != user.id
        or membership.organization_id != session.organization_id
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session membership invalid",
        )


async def resolve_user_from_access_token(
    db: AsyncSession,
    token: str,
) -> tuple[User, dict]:
    """Shared verifier for get_current_user and alternate auth paths."""
    try:
        payload = decode_token(token, expected_type="access")
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
        ) from None
    user_id = payload.get("sub")
    result = await db.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    await _enforce_access_session(db, user=user, payload=payload)
    return user, payload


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
    user, _payload = await resolve_user_from_access_token(db, token)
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
