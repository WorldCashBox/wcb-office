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
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Organization, OrganizationMembership, Session, User


def hash_refresh_token(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def new_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def assert_cookie_csrf(request: Request) -> None:
    """When server sessions are on, require Origin/Referer to match PUBLIC_URL host."""
    if not settings.auth_server_sessions:
        return
    public = urlparse(settings.public_url)
    expected_host = (public.hostname or "").lower()
    if not expected_host:
        return

    origin = request.headers.get("origin") or ""
    referer = request.headers.get("referer") or ""
    candidates = [origin, referer]
    for value in candidates:
        if not value:
            continue
        host = (urlparse(value).hostname or "").lower()
        if host == expected_host:
            return
        # Allow same public apex (office.demo vs demo) only exact PUBLIC_URL host.
    # Browser navigations always send Origin/Referer on credentialed POST from the app.
    # Missing both (e.g. curl /api tools) — allow when neither is present and Authorization used?
    # Plan: cookie login/refresh/logout — require match when Origin or Referer present;
    # if both missing, refuse when sessions flag on (fail closed for CSRF).
    if not origin and not referer:
        # Non-browser clients (tests) can send Origin explicitly.
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing Origin",
        )
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid Origin")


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
) -> tuple[Session, str]:
    """Create active session; returns (session, raw_refresh_token)."""
    org, membership = await _resolve_membership(db, user)
    raw = new_refresh_token()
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
    """Mark old session rotated; issue a new active session for same membership."""
    now = datetime.now(UTC)
    session.status = "rotated"
    session.revoked_at = now
    session.revoke_reason = "rotated"

    user = await db.get(User, session.user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")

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
