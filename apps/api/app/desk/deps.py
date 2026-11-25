"""Office session is the only login for Desk."""

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_current_user, require_org_slug
from app.desk.db import get_db
from app.desk.models import Membership, MembershipRole, Organization, User
from app.desk.seed_org import ensure_default_desk
from app.models import User as OfficeUser


class AuthContext:
    def __init__(self, user: User, org: Organization, membership: Membership):
        self.user = user
        self.org = org
        self.membership = membership


def desk_role(office_role: str) -> MembershipRole:
    if office_role in {"admin", "integrator", "owner"}:
        return MembershipRole.admin
    return MembershipRole.sales


def desk_department(role: MembershipRole) -> str:
    if role == MembershipRole.admin:
        return "general"
    return "sales"


async def _get_or_create_org(db: AsyncSession, slug: str) -> Organization:
    org = (await db.execute(select(Organization).where(Organization.slug == slug))).scalar_one_or_none()
    if org:
        return org
    nested = await db.begin_nested()
    try:
        org = Organization(slug=slug, name=slug, settings={})
        db.add(org)
        await db.flush()
        await nested.commit()
    except IntegrityError:
        await nested.rollback()
        org = (await db.execute(select(Organization).where(Organization.slug == slug))).scalar_one()
    return org


async def _get_or_create_user(db: AsyncSession, office_user: OfficeUser) -> User:
    row = await db.get(User, office_user.id)
    if row is None:
        email = (office_user.email or "").strip().lower()
        row = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if row is None:
        nested = await db.begin_nested()
        try:
            row = User(
                id=office_user.id,
                email=(office_user.email or "").strip().lower(),
                full_name=office_user.name or "",
                password_hash="",
                is_active=True,
            )
            db.add(row)
            await db.flush()
            await nested.commit()
        except IntegrityError:
            await nested.rollback()
            row = await db.get(User, office_user.id)
            if row is None:
                email = (office_user.email or "").strip().lower()
                row = (await db.execute(select(User).where(User.email == email))).scalar_one()
    else:
        row.full_name = office_user.name or row.full_name
        row.is_active = office_user.deleted_at is None
    return row


async def _get_or_create_membership(db: AsyncSession, org: Organization, user: User, role: MembershipRole) -> Membership:
    membership = (
        await db.execute(select(Membership).where(Membership.org_id == org.id, Membership.user_id == user.id))
    ).scalar_one_or_none()
    if membership is None:
        nested = await db.begin_nested()
        try:
            membership = Membership(
                org_id=org.id,
                user_id=user.id,
                role=role,
                department=desk_department(role),
            )
            db.add(membership)
            await db.flush()
            await nested.commit()
        except IntegrityError:
            await nested.rollback()
            membership = (
                await db.execute(select(Membership).where(Membership.org_id == org.id, Membership.user_id == user.id))
            ).scalar_one()
    elif membership.role != role:
        membership.role = role
        membership.department = desk_department(role)
    return membership


async def get_current_auth(
    office_user: OfficeUser = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    slug = require_org_slug(office_user)
    if office_user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User inactive")
    org = await _get_or_create_org(db, slug)
    user = await _get_or_create_user(db, office_user)
    role = desk_role(office_user.role)
    membership = await _get_or_create_membership(db, org, user, role)
    await ensure_default_desk(db, org)
    await db.commit()
    return AuthContext(user=user, org=org, membership=membership)
