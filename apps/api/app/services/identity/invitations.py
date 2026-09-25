"""Organization invitations."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.fio import format_fio
from app.models import Organization, OrganizationInvitation, OrganizationMembership, User
from app.security import hash_password
from app.services.identity import mail as identity_mail
from app.services.identity.tokens import hash_token, new_raw_token

INVITE_TTL_DAYS = 7
ALLOWED_ROLES = frozenset({"admin", "manager", "viewer"})


async def create_invitation(
    db: AsyncSession,
    *,
    org: Organization,
    inviter: User,
    email: str,
    role: str = "viewer",
) -> OrganizationInvitation:
    if role not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail="Invalid role")
    if role == "owner":
        raise HTTPException(status_code=400, detail="Cannot invite as owner")

    normalized = email.strip().lower()
    # Already a member?
    existing_user = (
        await db.execute(select(User).where(User.email == normalized, User.deleted_at.is_(None)))
    ).scalar_one_or_none()
    if existing_user is not None:
        mem = (
            await db.execute(
                select(OrganizationMembership).where(
                    OrganizationMembership.organization_id == org.id,
                    OrganizationMembership.user_id == existing_user.id,
                    OrganizationMembership.status == "active",
                )
            )
        ).scalar_one_or_none()
        if mem is not None:
            raise HTTPException(status_code=409, detail="User already a member")

    # Revoke prior pending invites for same email+org
    now = datetime.now(UTC)
    prior = (
        await db.execute(
            select(OrganizationInvitation).where(
                OrganizationInvitation.organization_id == org.id,
                OrganizationInvitation.email_normalized == normalized,
                OrganizationInvitation.status == "pending",
            )
        )
    ).scalars().all()
    for row in prior:
        row.status = "revoked"
        row.revoked_at = now

    raw = new_raw_token()
    invite = OrganizationInvitation(
        id=str(uuid4()),
        organization_id=org.id,
        email_normalized=normalized,
        role=role,
        token_hash=hash_token(raw),
        expires_at=now + timedelta(days=INVITE_TTL_DAYS),
        inviter_user_id=inviter.id,
        status="pending",
    )
    db.add(invite)
    await db.flush()

    link = f"{settings.public_url.rstrip('/')}/invite?token={raw}"
    await identity_mail.send_identity_email(
        to=normalized,
        subject=f"Приглашение в {org.name}",
        text=f"Вас пригласили в организацию «{org.name}». Принять: {link}",
        html=(
            f"<p>Вас пригласили в организацию «{org.name}».</p>"
            f'<p><a href="{link}">Принять приглашение</a></p>'
        ),
        kind="invitation",
        token=raw,
        link=link,
    )
    # Stash raw on instance for tests (not persisted)
    invite._raw_token = raw  # type: ignore[attr-defined]
    return invite


async def list_invitations(db: AsyncSession, *, org_id: str) -> list[OrganizationInvitation]:
    return list(
        (
            await db.execute(
                select(OrganizationInvitation)
                .where(
                    OrganizationInvitation.organization_id == org_id,
                    OrganizationInvitation.status == "pending",
                )
                .order_by(OrganizationInvitation.created_at.desc())
            )
        ).scalars().all()
    )


async def revoke_invitation(
    db: AsyncSession, *, org_id: str, invitation_id: str
) -> None:
    invite = await db.get(OrganizationInvitation, invitation_id)
    if invite is None or invite.organization_id != org_id:
        raise HTTPException(status_code=404, detail="Invitation not found")
    if invite.status != "pending":
        raise HTTPException(status_code=400, detail="Invitation not pending")
    invite.status = "revoked"
    invite.revoked_at = datetime.now(UTC)
    await db.flush()


async def accept_invitation(
    db: AsyncSession,
    *,
    token: str,
    password: str | None = None,
    first_name: str | None = None,
    last_name: str | None = None,
    acting_user: User | None = None,
) -> tuple[User, Organization]:
    token_hash = hash_token(token)
    invite = (
        await db.execute(
            select(OrganizationInvitation).where(OrganizationInvitation.token_hash == token_hash)
        )
    ).scalar_one_or_none()
    if invite is None or invite.status != "pending":
        raise HTTPException(status_code=400, detail="Invalid or expired invitation")
    now = datetime.now(UTC)
    expires = invite.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if expires <= now:
        invite.status = "expired"
        await db.flush()
        raise HTTPException(status_code=400, detail="Invalid or expired invitation")

    org = await db.get(Organization, invite.organization_id)
    if org is None or org.status != "active":
        raise HTTPException(status_code=400, detail="Organization unavailable")

    user = (
        await db.execute(
            select(User).where(
                User.email == invite.email_normalized,
                User.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()

    if acting_user is not None:
        if acting_user.email.lower() != invite.email_normalized:
            raise HTTPException(status_code=403, detail="Invitation email mismatch")
        user = acting_user

    if user is None:
        if not password or len(password) < 8:
            raise HTTPException(status_code=400, detail="Password required for new account")
        first = (first_name or "").strip() or "User"
        last = (last_name or "").strip()
        user = User(
            id=str(uuid4()),
            email=invite.email_normalized,
            password_hash=hash_password(password),
            first_name=first,
            last_name=last,
            middle_name="",
            name=format_fio(last, first, ""),
            role="manager" if invite.role == "manager" else (
                "admin" if invite.role == "admin" else "viewer"
            ),
            org_id=org.slug or "",
            modules=[],
        )
        db.add(user)
        await db.flush()
    else:
        # Multi-org: keep existing User.org_id unless empty
        if not (user.org_id or "").strip() and org.slug:
            user.org_id = org.slug

    mem = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == org.id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if mem is None:
        db.add(
            OrganizationMembership(
                id=str(uuid4()),
                organization_id=org.id,
                user_id=user.id,
                role=invite.role,
                status="active",
            )
        )

    invite.status = "accepted"
    invite.consumed_at = now
    await db.flush()
    return user, org
