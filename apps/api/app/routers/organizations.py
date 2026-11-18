"""Organizations list, switch, and invitations."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user, require_org_slug
from app.models import Organization, OrganizationMembership, User
from app.roles import is_org_admin_membership
from app.schemas import TokenResponse, UserOut
from app.security import (
    access_cookie_name,
    create_access_token,
    create_refresh_token,
    refresh_cookie_name,
)
from app.services import audit as audit_svc
from app.services.identity.invitations import (
    accept_invitation,
    create_invitation,
    invitation_context,
    invitation_status,
    list_invitations,
    revoke_invitation,
)
from app.services.identity.orgs import (
    create_organization_for_user,
    list_user_organizations,
    switch_organization,
)
from app.sessions import assert_cookie_csrf, find_active_session_by_refresh
from app.user_out import user_out

router = APIRouter(tags=["organizations"])
public_router = APIRouter(tags=["invitations"])


class CreateOrgIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)


class OrgOut(BaseModel):
    id: str
    name: str
    slug: str | None
    role: str
    is_current: bool = False


class InviteIn(BaseModel):
    email: EmailStr
    role: str = Field(default="viewer")


class InviteOut(BaseModel):
    id: str
    email: str
    role: str
    status: str
    expires_at: str | None = None


class InviteTokenIn(BaseModel):
    token: str = Field(min_length=8, max_length=256)


class InvitePreviewOut(BaseModel):
    organization: str
    mode: Literal["login", "accept", "register", "switch_account"]


class AcceptInviteIn(InviteTokenIn):
    password: str | None = Field(default=None, min_length=8, max_length=128)
    first_name: str = Field(default="", max_length=100)
    last_name: str = Field(default="", max_length=100)


def _set_cookies(response: Response, access: str, refresh: str) -> None:
    from app.routers.auth import _set_auth_cookies

    _set_auth_cookies(response, access, refresh)


def _device_meta(request: Request) -> dict:
    return {
        "ua": (request.headers.get("user-agent") or "")[:500],
        "ip": audit_svc.client_ip(request) or "",
    }


async def _current_session_id(request: Request, db: AsyncSession) -> str | None:
    """Session row behind this device's refresh cookie, if sessions are on."""
    if not settings.auth_server_sessions:
        return None
    raw = request.cookies.get(refresh_cookie_name())
    if not raw:
        return None
    session = await find_active_session_by_refresh(db, raw)
    return session.id if session else None


async def _optional_user(request: Request, db: AsyncSession) -> User | None:
    """Same verifier as get_current_user (incl. optional sid enforcement)."""
    from app.dependencies import resolve_user_from_access_token

    tok = request.cookies.get(access_cookie_name())
    if not tok:
        auth = request.headers.get("authorization") or ""
        if auth.lower().startswith("bearer "):
            tok = auth[7:].strip()
    if not tok:
        return None
    try:
        user, _payload = await resolve_user_from_access_token(db, tok)
    except HTTPException:
        return None
    return user


async def _current_org(db: AsyncSession, user: User) -> Organization:
    slug = require_org_slug(user)
    org = (
        await db.execute(select(Organization).where(Organization.slug == slug))
    ).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=403, detail="Organization not found")
    return org


async def _require_org_admin(
    db: AsyncSession, user: User
) -> tuple[Organization, OrganizationMembership]:
    org = await _current_org(db, user)
    membership = (
        await db.execute(
            select(OrganizationMembership).where(
                OrganizationMembership.organization_id == org.id,
                OrganizationMembership.user_id == user.id,
                OrganizationMembership.status == "active",
            )
        )
    ).scalar_one_or_none()
    if membership is None or not is_org_admin_membership(membership.role):
        raise HTTPException(status_code=403, detail="Forbidden")
    return org, membership


@router.get("/organizations", response_model=list[OrgOut])
async def get_organizations(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OrgOut]:
    current_slug = (user.org_id or "").strip()
    rows = await list_user_organizations(db, user)
    return [
        OrgOut(
            id=org.id,
            name=org.name,
            slug=org.slug,
            role=mem.role,
            is_current=bool(org.slug and org.slug == current_slug),
        )
        for org, mem in rows
    ]


@router.post("/organizations", response_model=TokenResponse, status_code=201)
async def post_create_organization(
    payload: CreateOrgIn,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    """Logged-in user creates another organization (multi-org). Not public signup."""
    assert_cookie_csrf(request)
    user, org, _mem, session, raw_refresh = await create_organization_for_user(
        db,
        user=user,
        name=payload.name,
        device_meta=_device_meta(request),
        current_session_id=await _current_session_id(request, db),
    )
    if settings.auth_server_sessions and session is not None and raw_refresh:
        access = create_access_token(user, sid=session.id)
        refresh = raw_refresh
    else:
        access = create_access_token(user)
        refresh = create_refresh_token(user)
    _set_cookies(response, access, refresh)
    await audit_svc.record(
        db,
        action="org_create",
        actor=user,
        entity_type="organization",
        entity_id=org.id,
        meta={"slug": org.slug, "name": org.name},
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return TokenResponse(access_token=access, user=user_out(user))


@router.post("/organizations/{organization_id}/switch", response_model=TokenResponse)
async def post_switch_org(
    organization_id: str,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    assert_cookie_csrf(request)
    user, org, _mem, session, raw_refresh = await switch_organization(
        db,
        user=user,
        organization_id=organization_id,
        device_meta=_device_meta(request),
        current_session_id=await _current_session_id(request, db),
    )
    if settings.auth_server_sessions and session is not None and raw_refresh:
        access = create_access_token(user, sid=session.id)
        refresh = raw_refresh
    else:
        access = create_access_token(user)
        refresh = create_refresh_token(user)
    _set_cookies(response, access, refresh)
    await audit_svc.record(
        db,
        action="org_switch",
        actor=user,
        entity_type="organization",
        entity_id=org.id,
        meta={"slug": org.slug},
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return TokenResponse(access_token=access, user=user_out(user))


@router.get("/organizations/current/invitations", response_model=list[InviteOut])
async def get_invitations(
    history: bool = False,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[InviteOut]:
    org, _ = await _require_org_admin(db, user)
    rows = await list_invitations(db, org_id=org.id, history=history)
    return [
        InviteOut(
            id=r.id,
            email=r.email_normalized,
            role=r.role,
            status=invitation_status(r),
            expires_at=r.expires_at.isoformat() if r.expires_at else None,
        )
        for r in rows
    ]


@router.post("/organizations/current/invitations", response_model=InviteOut, status_code=201)
async def post_invitation(
    payload: InviteIn,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> InviteOut:
    org, _ = await _require_org_admin(db, user)
    invite = await create_invitation(
        db, org=org, inviter=user, email=str(payload.email), role=payload.role
    )
    await audit_svc.record(
        db,
        action="invite_create",
        actor=user,
        entity_type="invitation",
        entity_id=invite.id,
        meta={"email": invite.email_normalized, "role": invite.role},
        request=request,
    )
    await db.commit()
    return InviteOut(
        id=invite.id,
        email=invite.email_normalized,
        role=invite.role,
        status=invite.status,
        expires_at=invite.expires_at.isoformat() if invite.expires_at else None,
    )


@router.delete("/organizations/current/invitations/{invitation_id}")
async def delete_invitation(
    invitation_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    assert_cookie_csrf(request)
    org, _ = await _require_org_admin(db, user)
    await revoke_invitation(db, org_id=org.id, invitation_id=invitation_id)
    await audit_svc.record(
        db,
        action="invite_revoke",
        actor=user,
        entity_type="invitation",
        entity_id=invitation_id,
        request=request,
    )
    await db.commit()
    return {"ok": True}


@public_router.post("/invitations/preview", response_model=InvitePreviewOut)
async def preview_invitation(payload: InviteTokenIn, request: Request, db: AsyncSession = Depends(get_db)):
    _, org, user = await invitation_context(db, token=payload.token)
    acting = await _optional_user(request, db)
    if acting and (user is None or acting.id != user.id):
        return InvitePreviewOut(organization=org.name, mode="switch_account")
    if user is None:
        return InvitePreviewOut(organization=org.name, mode="register")
    return InvitePreviewOut(organization=org.name, mode="accept" if acting else "login")


@public_router.post("/invitations/accept", response_model=TokenResponse)
async def accept_invitation_body(
    payload: AcceptInviteIn,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    assert_cookie_csrf(request)
    acting = await _optional_user(request, db)
    user, org = await accept_invitation(
        db,
        token=payload.token,
        password=payload.password,
        first_name=payload.first_name,
        last_name=payload.last_name,
        acting_user=acting,
    )
    if user.org_id != org.slug:
        # The compatibility module list belongs to the previous organization.
        set_committed_value(user, "modules", [])
    user, org, _, session, refresh = await switch_organization(
        db, user=user, organization_id=org.id, device_meta=_device_meta(request),
        current_session_id=await _current_session_id(request, db),
    )
    if session and refresh:
        access = create_access_token(user, sid=session.id)
    else:
        access = create_access_token(user)
        refresh = create_refresh_token(user)
    _set_cookies(response, access, refresh)
    await audit_svc.record(
        db,
        action="invite_accept",
        actor=user,
        entity_type="organization",
        entity_id=org.id,
        meta={"email": user.email},
        request=request,
    )
    await db.commit()
    await db.refresh(user)
    return TokenResponse(access_token=access, user=user_out(user))
