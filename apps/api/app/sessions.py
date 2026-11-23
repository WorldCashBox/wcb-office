"""Server-side sessions and opaque refresh (Slice 4).

Access JWT stays HS256; refresh becomes opaque when AUTH_SERVER_SESSIONS is on.
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse
from uuid import uuid4

from fastapi import HTTPException, Request, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Organization, OrganizationMembership, Session, User


def hash_refresh_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def normalize_origin(value: str) -> str | None:
    """Return scheme://host[:port] for exact Origin matching. Reject opaque/null."""
    raw = (value or "").strip()
    if not raw or raw.lower() in {"null", "opaque"}:
        return None
    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https"}:
        return None
    host = (parsed.hostname or "").lower()
    if not host:
        return None
    port = parsed.port
    if port is None:
        return f"{parsed.scheme}://{host}"
    return f"{parsed.scheme}://{host}:{port}"


def cookie_csrf_allowed_origins(*, allow_hub: bool) -> set[str]:
    """Exact Origins allowed for cookie-authenticated mutations."""
    allowed: set[str] = set()
    public = normalize_origin(settings.public_url)
    if public:
        allowed.add(public)
    # Same-origin variants from CORS_ORIGINS that match Office public host.
    public_host = (urlparse(settings.public_url).hostname or "").lower()
    for origin in settings.cors_origin_list:
        norm = normalize_origin(origin)
        if not norm:
            continue
        host = (urlparse(norm).hostname or "").lower()
        if host == public_host:
            allowed.add(norm)
    if allow_hub:
        for origin in settings.cookie_csrf_extra_origin_list:
            norm = normalize_origin(origin)
            if norm:
                allowed.add(norm)
    return allowed


def assert_cookie_csrf(request: Request, *, allow_hub: bool = False) -> None:
    """CSRF for cookie mutations when server sessions are on.

    - Origin is required (missing / null / opaque → 403).
    - Match is exact scheme+host+port against allowlist.
    - Referer is never a substitute for a bad/missing Origin.
    - Login/signup/switch-org keep Office-only origins (allow_hub=False).
    - Refresh/logout may also allow exact Hub Origins (allow_hub=True).
    """
    if not settings.auth_server_sessions:
        return

    origin_raw = request.headers.get("origin") or ""
    origin = normalize_origin(origin_raw)
    if origin is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing Origin",
        )

    allowed = cookie_csrf_allowed_origins(allow_hub=allow_hub)
    if origin not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid Origin",
        )


async def _resolve_membership(
    db: AsyncSession, user: User
) -> tuple[Organization, OrganizationMembership]:
    slug = (user.org_id or "").strip()
    if not slug:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User has no organization",
        )
    org = (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none()
    if org is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Organization not found",
        )
    if org.status != "active":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Organization inactive",
        )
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
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Membership not found",
        )
    return org, membership


async def issue_session(
    db: AsyncSession,
    user: User,
    *,
    device_meta: dict | None = None,
    raw_refresh_token: str | None = None,
) -> tuple[Session, str]:
    """Create active session; returns (session, raw_refresh_token)."""
    org, membership = await _resolve_membership(db, user)
    raw = raw_refresh_token or new_refresh_token()
    now = datetime.now(UTC)
    session = Session(
        id=str(uuid4()),
        user_id=user.id,
        organization_id=org.id,
        membership_id=membership.id,
        refresh_token_hash=hash_refresh_token(raw),
        status="active",
        expires_at=now + timedelta(days=settings.refresh_token_expire_days),
        last_seen_at=now,
        device_meta=device_meta or {},
    )
    db.add(session)
    await db.flush()
    return session, raw


async def find_active_session_by_refresh(
    db: AsyncSession, raw_refresh: str
) -> Session | None:
    token_hash = hash_refresh_token(raw_refresh)
    session = (
        await db.execute(
            select(Session).where(
                Session.refresh_token_hash == token_hash,
                Session.status == "active",
            )
        )
    ).scalar_one_or_none()
    if session is None:
        return None
    now = datetime.now(UTC)
    expires = session.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        session.status = "expired"
        session.revoked_at = now
        session.revoke_reason = "expired"
        await db.flush()
        return None
    return session


async def rotate_session(
    db: AsyncSession,
    session: Session,
    *,
    device_meta: dict | None = None,
) -> tuple[Session, str]:
    """Atomically claim+rotate one active session; losers get 401.

    Uses compare-and-update on status so parallel refresh with the same opaque
    token cannot create two active replacements.
    """
    now = datetime.now(UTC)
    claim = await db.execute(
        update(Session)
        .where(Session.id == session.id, Session.status == "active")
        .values(
            status="rotated",
            revoked_at=now,
            revoke_reason="rotated",
        )
        .returning(Session.id)
    )
    claimed_id = claim.scalar_one_or_none()
    if claimed_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh",
        )

    user = await db.get(User, session.user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")

    org = await db.get(Organization, session.organization_id)
    if org is None or org.status != "active":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Organization inactive",
        )
    membership = await db.get(OrganizationMembership, session.membership_id)
    if membership is None or membership.status != "active":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Membership not found",
        )

    raw = new_refresh_token()
    new_session = Session(
        id=str(uuid4()),
        user_id=session.user_id,
        organization_id=session.organization_id,
        membership_id=session.membership_id,
        refresh_token_hash=hash_refresh_token(raw),
        status="active",
        expires_at=now + timedelta(days=settings.refresh_token_expire_days),
        last_seen_at=now,
        device_meta=device_meta if device_meta is not None else (session.device_meta or {}),
    )
    db.add(new_session)
    await db.flush()
    return new_session, raw


async def revoke_session(
    db: AsyncSession,
    session: Session | None,
    *,
    reason: str = "logout",
) -> None:
    if session is None:
        return
    if session.status != "active":
        return
    now = datetime.now(UTC)
    session.status = "revoked"
    session.revoked_at = now
    session.revoke_reason = reason
    await db.flush()


async def revoke_by_refresh(db: AsyncSession, raw_refresh: str | None) -> None:
    if not raw_refresh:
        return
    session = await find_active_session_by_refresh(db, raw_refresh)
    await revoke_session(db, session, reason="logout")


async def load_active_session(
    db: AsyncSession,
    sid: str,
    *,
    user_id: str,
) -> Session | None:
    """Return active, non-expired session owned by user_id, or None."""
    session = await db.get(Session, sid)
    if session is None:
        return None
    if session.user_id != user_id:
        return None
    if session.status != "active":
        return None
    now = datetime.now(UTC)
    expires = session.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        session.status = "expired"
        session.revoked_at = now
        session.revoke_reason = "expired"
        await db.flush()
        return None
    return session
