"""Signup request + email verification → org provisioning."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.fio import format_fio
from app.models import (
    Organization,
    OrganizationEntitlement,
    OrganizationMembership,
    OrganizationSubscription,
    SignupRequest,
    User,
)
from app.security import hash_password, verify_password
from app.services.identity import mail as identity_mail
from app.services.identity.offering import ensure_default_signup_offering, offering_module_keys
from app.services.identity.tokens import hash_token, new_raw_token
from app.services import audit as audit_svc

VERIFY_TTL_HOURS = 48
NEUTRAL_OK = {"ok": True}
# Stable login details when signup exists but User is not created yet.
EMAIL_NOT_VERIFIED = "email_not_verified"
SIGNUP_EXPIRED = "signup_expired"
TOKEN_INVALID = "Ссылка недействительна или устарела. Запросите новое письмо на странице входа или регистрации."


def _normalize_email(email: str) -> str:
    return email.strip().lower()


def _verify_mail_bodies(link: str) -> tuple[str, str]:
    text = (
        "Чтобы завершить регистрацию в WorldCashBox Office, подтвердите email.\n\n"
        f"Откройте ссылку (действует {VERIFY_TTL_HOURS} ч.):\n{link}\n\n"
        "Без этого шага войти в Офис нельзя.\n"
        "Если вы не регистрировались — просто проигнорируйте письмо."
    )
    html = (
        "<p>Чтобы завершить регистрацию в <strong>WorldCashBox Office</strong>, "
        "подтвердите email.</p>"
        f'<p><a href="{link}">Подтвердить email</a></p>'
        f"<p>Ссылка действует {VERIFY_TTL_HOURS} ч. Без подтверждения войти нельзя.</p>"
        f'<p style="color:#666;font-size:12px">Если кнопка не открывается: {link}</p>'
        "<p style=\"color:#666;font-size:12px\">Если вы не регистрировались — проигнорируйте письмо.</p>"
    )
    return text, html


async def pending_signup_login_block(
    db: AsyncSession, *, email: str, password: str
) -> str | None:
    """Return login detail code if open SignupRequest matches password, else None."""
    normalized = _normalize_email(email)
    req = (
        await db.execute(
            select(SignupRequest)
            .where(
                SignupRequest.email_normalized == normalized,
                SignupRequest.consumed_at.is_(None),
            )
            .order_by(SignupRequest.created_at.desc())
        )
    ).scalars().first()
    if req is None or not verify_password(password, req.password_hash):
        return None
    expires = req.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= datetime.now(UTC):
        return SIGNUP_EXPIRED
    return EMAIL_NOT_VERIFIED


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    if not base:
        base = "org"
    return base[:80]


async def _unique_slug(db: AsyncSession, base: str) -> str:
    slug = base
    n = 0
    while True:
        hit = (
            await db.execute(select(Organization).where(Organization.slug == slug))
        ).scalar_one_or_none()
        if hit is None:
            return slug
        n += 1
        slug = f"{base}-{n}"


def _require_signup_enabled() -> None:
    if not settings.auth_signup_enabled:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Регистрация недоступна")


async def create_signup_request(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    org_name: str,
    first_name: str = "",
    last_name: str = "",
) -> dict:
    _require_signup_enabled()
    identity_mail.require_smtp_for_public_identity()
    display = email.strip()
    normalized = _normalize_email(email)
    org_name = (org_name or "").strip()
    if not org_name:
        raise HTTPException(status_code=400, detail="Укажите название организации")
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="Пароль слишком короткий (минимум 8 символов)")

    existing_user = (
        await db.execute(select(User).where(User.email == normalized, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if existing_user is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Этот email уже зарегистрирован. Войдите и выберите или создайте организацию.",
        )

    slug_base = _slugify(org_name)
    slug_taken = (
        await db.execute(select(Organization).where(Organization.slug == slug_base))
    ).scalar_one_or_none()
    if slug_taken is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Организация с таким названием уже есть. Выберите другое название.",
        )

    raw = new_raw_token()
    now = datetime.now(UTC)
    # Invalidate prior open requests for same email
    prior = (
        await db.execute(
            select(SignupRequest).where(
                SignupRequest.email_normalized == normalized,
                SignupRequest.consumed_at.is_(None),
            )
        )
    ).scalars().all()
    for row in prior:
        row.consumed_at = now

    req = SignupRequest(
        id=str(uuid4()),
        email_normalized=normalized,
        email_display=display,
        password_hash=hash_password(password),
        org_name=org_name,
        first_name=(first_name or "").strip(),
        last_name=(last_name or "").strip(),
        verification_token_hash=hash_token(raw),
        expires_at=now + timedelta(hours=VERIFY_TTL_HOURS),
        attempts=0,
    )
    db.add(req)
    await db.flush()

    link = f"{settings.public_url.rstrip('/')}/verify?token={raw}"
    text, html = _verify_mail_bodies(link)
    try:
        await identity_mail.send_identity_email(
            to=normalized,
            subject="Подтвердите email — WorldCashBox Office",
            text=text,
            html=html,
            kind="signup_verify",
            token=raw,
            link=link,
        )
        await audit_svc.record(
            db,
            action="identity.email_sent",
            meta={"kind": "signup_verify"},
        )
    except HTTPException:
        await audit_svc.record(
            db,
            action="identity.email_failed",
            meta={"kind": "signup_verify"},
        )
        await audit_svc.record(db, action="signup.failed", meta={"reason": "email"})
        raise
    except Exception:
        await audit_svc.record(
            db,
            action="identity.email_failed",
            meta={"kind": "signup_verify"},
        )
        await audit_svc.record(db, action="signup.failed", meta={"reason": "email"})
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Не удалось отправить письмо. Попробуйте позже или напишите в поддержку.",
        ) from None

    await audit_svc.record(db, action="signup.requested", meta={"org_name": org_name})
    return NEUTRAL_OK


async def resend_verification(db: AsyncSession, *, email: str) -> dict:
    _require_signup_enabled()
    identity_mail.require_smtp_for_public_identity()
    normalized = _normalize_email(email)
    req = (
        await db.execute(
            select(SignupRequest)
            .where(
                SignupRequest.email_normalized == normalized,
                SignupRequest.consumed_at.is_(None),
            )
            .order_by(SignupRequest.created_at.desc())
        )
    ).scalars().first()
    if req is None:
        return NEUTRAL_OK

    # Renew even if the previous link expired — otherwise resend silently does nothing.
    now = datetime.now(UTC)
    raw = new_raw_token()
    req.verification_token_hash = hash_token(raw)
    req.expires_at = now + timedelta(hours=VERIFY_TTL_HOURS)
    req.attempts = 0
    await db.flush()

    link = f"{settings.public_url.rstrip('/')}/verify?token={raw}"
    text, html = _verify_mail_bodies(link)
    try:
        await identity_mail.send_identity_email(
            to=normalized,
            subject="Подтвердите email — WorldCashBox Office",
            text=text,
            html=html,
            kind="signup_verify",
            token=raw,
            link=link,
        )
        await audit_svc.record(
            db,
            action="identity.email_sent",
            meta={"kind": "signup_verify"},
        )
    except HTTPException:
        await audit_svc.record(
            db,
            action="identity.email_failed",
            meta={"kind": "signup_verify"},
        )
        raise
    except Exception:
        await audit_svc.record(
            db,
            action="identity.email_failed",
            meta={"kind": "signup_verify"},
        )
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Не удалось отправить письмо. Попробуйте позже или напишите в поддержку.",
        ) from None
    return NEUTRAL_OK


async def verify_signup(db: AsyncSession, *, token: str) -> User:
    _require_signup_enabled()
    token_hash = hash_token(token)
    req = (
        await db.execute(
            select(SignupRequest).where(SignupRequest.verification_token_hash == token_hash)
        )
    ).scalar_one_or_none()
    if req is None:
        await audit_svc.record(db, action="signup.failed", meta={"reason": "bad_token"})
        raise HTTPException(status_code=400, detail=TOKEN_INVALID)

    now = datetime.now(UTC)
    # Idempotent: already consumed → return existing user if present
    if req.consumed_at is not None:
        user = (
            await db.execute(
                select(User).where(
                    User.email == req.email_normalized,
                    User.deleted_at.is_(None),
                )
            )
        ).scalar_one_or_none()
        if user is None:
            raise HTTPException(status_code=400, detail=TOKEN_INVALID)
        return user

    expires = req.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        raise HTTPException(status_code=400, detail=TOKEN_INVALID)

    req.attempts += 1
    if req.attempts > 20:
        raise HTTPException(status_code=400, detail=TOKEN_INVALID)

    existing = (
        await db.execute(
            select(User).where(User.email == req.email_normalized, User.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if existing is not None:
        req.consumed_at = now
        await db.flush()
        return existing

    offering = await ensure_default_signup_offering(db)
    slug = await _unique_slug(db, _slugify(req.org_name))
    module_keys = await offering_module_keys(db, offering, org_slug=slug)

    first = (req.first_name or "").strip() or "User"
    last = (req.last_name or "").strip()
    user = User(
        id=str(uuid4()),
        email=req.email_normalized,
        password_hash=req.password_hash,
        first_name=first,
        last_name=last,
        middle_name="",
        name=format_fio(last, first, ""),
        role="admin",
        org_id=slug,
        modules=list(module_keys),
    )
    db.add(user)
    await db.flush()

    org = Organization(
        id=str(uuid4()),
        name=req.org_name.strip(),
        slug=slug,
        status="active",
        entitlements_version=1,
    )
    db.add(org)
    await db.flush()

    membership = OrganizationMembership(
        id=str(uuid4()),
        organization_id=org.id,
        user_id=user.id,
        role="owner",
        status="active",
    )
    db.add(membership)

    db.add(
        OrganizationSubscription(
            id=str(uuid4()),
            organization_id=org.id,
            offering_id=offering.id,
            status="active",
            source="signup",
        )
    )
    for key in module_keys:
        db.add(
            OrganizationEntitlement(
                id=str(uuid4()),
                organization_id=org.id,
                capability_key=key,
                value_json={"enabled": True},
                source="offering",
            )
        )

    req.consumed_at = now
    await db.flush()
    await audit_svc.record(
        db,
        action="signup.verified",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        meta={"org_id": slug},
    )
    return user
