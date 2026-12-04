"""Periodic cleanup of expired identity/session rows."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    McpOAuthRequest,
    OrganizationInvitation,
    PasswordResetToken,
    Session,
    SignupRequest,
)
from app.rate_limit import prune_old_buckets


async def run_lifecycle(db: AsyncSession) -> dict[str, Any]:
    now = datetime.now(UTC)

    signup_del = await db.execute(
        delete(SignupRequest).where(
            SignupRequest.expires_at < now,
            SignupRequest.consumed_at.is_(None),
        )
    )
    reset_del = await db.execute(
        delete(PasswordResetToken).where(
            PasswordResetToken.expires_at < now,
            PasswordResetToken.consumed_at.is_(None),
        )
    )
    # Also drop long-consumed reset tokens older than expiry (already used)
    reset_old = await db.execute(
        delete(PasswordResetToken).where(
            PasswordResetToken.consumed_at.is_not(None),
            PasswordResetToken.expires_at < now,
        )
    )
    invites = await db.execute(
        update(OrganizationInvitation)
        .where(
            OrganizationInvitation.status == "pending",
            OrganizationInvitation.expires_at < now,
        )
        .values(status="expired")
    )
    sessions = await db.execute(
        update(Session)
        .where(
            Session.status == "active",
            Session.expires_at < now,
        )
        .values(status="expired", revoke_reason="expired")
    )
    buckets = await prune_old_buckets(db, older_than_hours=48)
    await db.execute(delete(McpOAuthRequest).where(McpOAuthRequest.expires_at <= now))
    await db.flush()

    return {
        "signup_requests_deleted": int(signup_del.rowcount or 0),
        "password_reset_deleted": int((reset_del.rowcount or 0) + (reset_old.rowcount or 0)),
        "invitations_expired": int(invites.rowcount or 0),
        "sessions_expired": int(sessions.rowcount or 0),
        "rate_limit_buckets_pruned": buckets,
        "at": now.isoformat(),
    }


async def identity_ops_snapshot(db: AsyncSession) -> dict[str, Any]:
    """WCB-admin ops view: SMTP, default offering, recent audit counts."""
    from datetime import timedelta

    from sqlalchemy import func

    from app.config import settings
    from app.models import AuditEvent, Offering
    from app.services.identity.mail import smtp_ready

    since = datetime.now(UTC) - timedelta(hours=24)
    actions = [
        "signup.requested",
        "signup.verified",
        "signup.failed",
        "identity.email_sent",
        "identity.email_failed",
        "auth.rate_limited",
        "signup_verified",
    ]
    counts: dict[str, int] = {}
    for action in actions:
        n = (
            await db.execute(
                select(func.count())
                .select_from(AuditEvent)
                .where(AuditEvent.action == action, AuditEvent.created_at >= since)
            )
        ).scalar_one()
        counts[action] = int(n or 0)

    default = (
        await db.execute(
            select(Offering).where(
                Offering.is_default_signup.is_(True),
                Offering.status == "active",
            )
        )
    ).scalar_one_or_none()

    return {
        "smtp_ready": smtp_ready(),
        "signup_enabled": bool(settings.auth_signup_enabled),
        "default_offering": (
            {"id": default.id, "name": default.name} if default is not None else None
        ),
        "audit_24h": counts,
    }
