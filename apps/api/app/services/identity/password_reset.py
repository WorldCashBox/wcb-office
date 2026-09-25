"""Password forgot / reset via hashed tokens."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import PasswordResetToken, Session, User
from app.security import hash_password
from app.services.identity import mail as identity_mail
from app.services.identity.tokens import hash_token, new_raw_token

RESET_TTL_HOURS = 2
NEUTRAL_OK = {"ok": True}


async def forgot_password(db: AsyncSession, *, email: str) -> dict:
    normalized = email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if user is None:
        return NEUTRAL_OK

    now = datetime.now(UTC)
    # Invalidate prior unused tokens
    prior = (
        await db.execute(
            select(PasswordResetToken).where(
                PasswordResetToken.user_id == user.id,
                PasswordResetToken.consumed_at.is_(None),
            )
        )
    ).scalars().all()
    for row in prior:
        row.consumed_at = now

    raw = new_raw_token()
    db.add(
        PasswordResetToken(
            id=str(uuid4()),
            user_id=user.id,
            token_hash=hash_token(raw),
            expires_at=now + timedelta(hours=RESET_TTL_HOURS),
        )
    )
    await db.flush()

    link = f"{settings.public_url.rstrip('/')}/reset-password?token={raw}"
    await identity_mail.send_identity_email(
        to=normalized,
        subject="Сброс пароля WorldCashBox Office",
        text=f"Ссылка для сброса пароля (действует {RESET_TTL_HOURS} ч.): {link}",
        html=f'<p>Ссылка для сброса пароля:</p><p><a href="{link}">{link}</a></p>',
        kind="password_reset",
        token=raw,
        link=link,
    )
    return NEUTRAL_OK


async def reset_password(db: AsyncSession, *, token: str, new_password: str) -> User:
    if len(new_password) < 8:
        raise HTTPException(status_code=400, detail="Password too short")
    token_hash = hash_token(token)
    row = (
        await db.execute(
            select(PasswordResetToken).where(PasswordResetToken.token_hash == token_hash)
        )
    ).scalar_one_or_none()
    if row is None or row.consumed_at is not None:
        raise HTTPException(status_code=400, detail="Invalid or expired token")
    now = datetime.now(UTC)
    expires = row.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        raise HTTPException(status_code=400, detail="Invalid or expired token")

    user = await db.get(User, row.user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=400, detail="Invalid or expired token")

    user.password_hash = hash_password(new_password)
    row.consumed_at = now

    # Revoke all active sessions for this user
    sessions = (
        await db.execute(
            select(Session).where(Session.user_id == user.id, Session.status == "active")
        )
    ).scalars().all()
    for sess in sessions:
        sess.status = "revoked"
        sess.revoked_at = now
        sess.revoke_reason = "password_reset"
    await db.flush()
    return user
