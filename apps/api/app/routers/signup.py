"""Public signup / verification endpoints (AUTH_SIGNUP_ENABLED)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.rate_limit import allow as rate_allow
from app.schemas import TokenResponse, UserOut
from app.security import create_access_token, create_refresh_token
from app.services import audit as audit_svc
from app.services.identity.signup import create_signup_request, resend_verification, verify_signup
from app.sessions import assert_cookie_csrf, issue_session

router = APIRouter(prefix="/signup", tags=["signup"])

_LIMIT = 5
_WINDOW = 3600.0


class SignupIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    org_name: str = Field(min_length=1, max_length=255)
    first_name: str = Field(default="", max_length=100)
    last_name: str = Field(default="", max_length=100)


class EmailIn(BaseModel):
    email: EmailStr


class VerifyIn(BaseModel):
    token: str = Field(min_length=8, max_length=256)


def _set_cookies(response: Response, access: str, refresh: str) -> None:
    from app.routers.auth import _set_auth_cookies

    _set_auth_cookies(response, access, refresh)


def _device_meta(request: Request) -> dict:
    return {
        "ua": (request.headers.get("user-agent") or "")[:500],
        "ip": audit_svc.client_ip(request) or "",
    }


@router.post("")
async def signup(
    payload: SignupIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    ip = audit_svc.client_ip(request) or "unknown"
    if not rate_allow(f"signup:{ip}", limit=_LIMIT, window_sec=_WINDOW):
        raise HTTPException(status_code=429, detail="Too many requests")
    if not rate_allow(f"signup:{payload.email.lower()}", limit=_LIMIT, window_sec=_WINDOW):
        raise HTTPException(status_code=429, detail="Too many requests")
    result = await create_signup_request(
        db,
        email=str(payload.email),
        password=payload.password,
        org_name=payload.org_name,
        first_name=payload.first_name,
        last_name=payload.last_name,
    )
    await db.commit()
    return result


@router.post("/resend-verification")
async def signup_resend(
    payload: EmailIn,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    ip = audit_svc.client_ip(request) or "unknown"
    if not rate_allow(f"signup_resend:{ip}", limit=_LIMIT, window_sec=_WINDOW):
        raise HTTPException(status_code=429, detail="Too many requests")
    result = await resend_verification(db, email=str(payload.email))
    await db.commit()
    return result


@router.post("/verify", response_model=TokenResponse)
async def signup_verify(
    payload: VerifyIn,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    assert_cookie_csrf(request)
    ip = audit_svc.client_ip(request) or "unknown"
    if not rate_allow(f"signup_verify:{ip}", limit=20, window_sec=3600.0):
        raise HTTPException(status_code=429, detail="Too many requests")
    user = await verify_signup(db, token=payload.token)
    if settings.auth_server_sessions:
        session, refresh = await issue_session(db, user, device_meta=_device_meta(request))
        access = create_access_token(user, sid=session.id)
    else:
        access = create_access_token(user)
        refresh = create_refresh_token(user)
    _set_cookies(response, access, refresh)
    await audit_svc.record(
        db,
        action="signup_verified",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        meta={"email": user.email, "org_id": user.org_id},
        ip=ip,
    )
    await db.commit()
    return TokenResponse(access_token=access, user=UserOut.model_validate(user))
