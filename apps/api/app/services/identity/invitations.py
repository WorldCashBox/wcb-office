"""Organization invitations."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from html import escape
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
ALLOWED_ROLES = frozenset({"admin", "manager", "viewer"})  # integrator: ops/code only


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
            ).with_for_update()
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
    org_name = escape(org.name)
    await identity_mail.send_identity_email(
        to=normalized,
        subject=f"Приглашение в {org.name}",
        text=f"Вас пригласили в «{org.name}» в Office. Откройте ссылку, чтобы принять приглашение: {link}\nСсылка действует {INVITE_TTL_DAYS} дней.",
        html=(
            f"<p>Вас пригласили в «{org_name}» в Office.</p>"
            f'<p><a href="{escape(link)}">Принять приглашение</a></p>'
            f"<p>Ссылка действует {INVITE_TTL_DAYS} дней.</p>"
        ),
        kind="invitation",
        token=raw,
        link=link,
    )
    # Stash raw on instance for tests (not persisted)
    invite._raw_token = raw  # type: ignore[attr-defined]
    return invite


def invitation_status(invite: OrganizationInvitation) -> str:
    expires = invite.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=UTC)
    if invite.status == "pending" and expires <= datetime.now(UTC):
        return "expired"
    return invite.status


async def list_invitations(db: AsyncSession, *, org_id: str, history: bool = False) -> list[OrganizationInvitation]:
    query = select(OrganizationInvitation).where(OrganizationInvitation.organization_id == org_id)
    if not history:
        query = query.where(OrganizationInvitation.status == "pending", OrganizationInvitation.expires_at > datetime.now(UTC))
    else:
        query = query.limit(50)
    return list(
        (
            await db.execute(
                query.order_by(OrganizationInvitation.created_at.desc(), OrganizationInvitation.id.desc())
            )
        ).scalars().all()
    )


async def revoke_invitation(
    db: AsyncSession, *, org_id: str, invitation_id: str
) -> None:
    invite = await db.get(OrganizationInvitation, invitation_id, with_for_update=True)
    if invite is None or invite.organization_id != org_id:
        raise HTTPException(status_code=404, detail="Приглашение не найдено.")
    if invitation_status(invite) != "pending":
        raise HTTPException(status_code=409, detail="Приглашение больше не ожидает принятия.")
    invite.status = "revoked"
    invite.revoked_at = datetime.now(UTC)
    await db.flush()


async def invitation_context(
    db: AsyncSession, *, token: str, lock: bool = False,
) -> tuple[OrganizationInvitation, Organization, User | None]:
    query = select(OrganizationInvitation).where(OrganizationInvitation.token_hash == hash_token(token))
    invite = (await db.execute(query.with_for_update() if lock else query)).scalar_one_or_none()
    if invite is None:
        raise HTTPException(400, "Приглашение не найдено. Попросите администратора отправить новое.")
    state = invitation_status(invite)
    messages = {
        "accepted": "Это приглашение уже принято. Войдите в Office и выберите организацию.",
        "revoked": "Это приглашение отозвано. Попросите администратора отправить новое.",
        "expired": "Срок приглашения истёк. Попросите администратора отправить новое.",
    }
    if state != "pending":
        raise HTTPException(400, messages.get(state, "Приглашение больше не действует."))
    org = await db.get(Organization, invite.organization_id)
    if org is None or org.status != "active" or not org.slug:
        raise HTTPException(400, "Организация недоступна. Обратитесь к администратору.")
    user = (await db.execute(select(User).where(
        User.email == invite.email_normalized, User.deleted_at.is_(None),
    ))).scalar_one_or_none()
    return invite, org, user


async def accept_invitation(
    db: AsyncSession,
    *,
    token: str,
    password: str | None = None,
    first_name: str | None = None,
    last_name: str | None = None,
    acting_user: User | None = None,
) -> tuple[User, Organization]:
    invite, org, user = await invitation_context(db, token=token, lock=True)
    if acting_user is not None and (user is None or acting_user.id != user.id):
        raise HTTPException(403, "Выйдите из текущего аккаунта и откройте приглашение снова.")
    if user is not None and acting_user is None:
        raise HTTPException(403, "Войдите в Office с адресом, на который пришло приглашение.")

    if user is None:
        if not password or len(password) < 8:
            raise HTTPException(400, "Придумайте пароль длиной не меньше 8 символов.")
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
    elif not (user.org_id or "").strip() and org.slug:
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
    invite.consumed_at = datetime.now(UTC)
    await db.flush()
    return user, org
