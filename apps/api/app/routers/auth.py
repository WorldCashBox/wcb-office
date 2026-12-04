import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.mcp_urls import resource_url
from app.fio import apply_fio
from app.models import User
from app.rate_limit_http import enforce_rate_limit
from app.schemas import LoginRequest, MeUpdateIn, PublicConfig, TokenResponse, UserOut
from app.security import (
    access_cookie_name,
    cookie_kwargs,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    refresh_cookie_name,
    verify_password,
)
from app.services import audit as audit_svc
from app.services.identity.signup import (
    EMAIL_NOT_VERIFIED,
    SIGNUP_EXPIRED,
    pending_signup_login_block,
)
from app.session_context import apply_session_context, apply_legacy_access
from app.sessions import (
    assert_cookie_csrf,
    cookie_csrf_allowed_origins,
    find_active_session_by_refresh,
    issue_session,
    normalize_origin,
    revoke_by_refresh,
    rotate_session,
)
from app.user_out import user_out


router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


def _refresh_origin_label(request: Request) -> str:
    origin = normalize_origin(request.headers.get("origin") or "")
    if origin is None:
        return "missing"
    if origin not in cookie_csrf_allowed_origins(allow_hub=True):
        return "untrusted"
    return origin.removeprefix("https://").removeprefix("http://")


def _log_refresh_rejection(request: Request, reason: str) -> None:
    """Log only a reason code and allowlisted origin; never log cookie/token/user data."""
    logger.warning(
        "auth_refresh_rejected reason=%s origin=%s",
        reason,
        _refresh_origin_label(request),
    )

_LOGIN_LIMIT = 10
_LOGIN_WINDOW_SEC = 60.0
# Slow guessing stays under the per-minute cap, so cap the hour too.
_LOGIN_HOUR_LIMIT_IP = 120
_LOGIN_HOUR_LIMIT_EMAIL = 30
_LOGIN_HOUR_WINDOW_SEC = 3600.0


def _set_auth_cookies(response: Response, access: str, refresh: str) -> None:
    kw = cookie_kwargs()
    response.set_cookie(
        access_cookie_name(),
        access,
        max_age=settings.access_token_expire_minutes * 60,
        **kw,
    )
    response.set_cookie(
        refresh_cookie_name(),
        refresh,
        max_age=settings.refresh_token_expire_days * 24 * 3600,
        **kw,
    )


def _device_meta(request: Request) -> dict:
    return {
        "ua": (request.headers.get("user-agent") or "")[:500],
        "ip": audit_svc.client_ip(request) or "",
    }


@router.post("/login", response_model=TokenResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    assert_cookie_csrf(request)
    ip = audit_svc.client_ip(request) or "unknown"
    await enforce_rate_limit(
        db,
        f"login:{ip}",
        limit=_LOGIN_LIMIT,
        window_sec=_LOGIN_WINDOW_SEC,
        request=request,
        detail="Too many login attempts",
    )
    await enforce_rate_limit(
        db,
        f"login:{payload.email.lower()}",
        limit=_LOGIN_LIMIT,
        window_sec=_LOGIN_WINDOW_SEC,
        request=request,
        detail="Too many login attempts",
    )
    await enforce_rate_limit(
        db,
        f"login-h:{ip}",
        limit=_LOGIN_HOUR_LIMIT_IP,
        window_sec=_LOGIN_HOUR_WINDOW_SEC,
        request=request,
        detail="Too many login attempts",
    )
    await enforce_rate_limit(
        db,
        f"login-h:{payload.email.lower()}",
        limit=_LOGIN_HOUR_LIMIT_EMAIL,
        window_sec=_LOGIN_HOUR_WINDOW_SEC,
        request=request,
        detail="Too many login attempts",
    )
    email = str(payload.email).strip().lower()
    result = await db.execute(select(User).where(User.email == email, User.deleted_at.is_(None)))
    user = result.scalar_one_or_none()
    if not user or not verify_password(payload.password, user.password_hash):
        # Registration started but User not created yet — do not look like a wrong password.
        if user is None:
            block = await pending_signup_login_block(db, email=email, password=payload.password)
            if block in (EMAIL_NOT_VERIFIED, SIGNUP_EXPIRED):
                await audit_svc.record(
                    db,
                    action="login_failed",
                    entity_type="session",
                    meta={"email": email, "reason": block},
                    ip=ip,
                )
                await db.commit()
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=block)
        await audit_svc.record(
            db,
            action="login_failed",
            entity_type="session",
            meta={"email": email},
            ip=ip,
        )
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")

    if settings.auth_server_sessions:
        session, refresh = await issue_session(db, user, device_meta=_device_meta(request))
        await apply_session_context(db, user=user, session=session)
        access = create_access_token(user, sid=session.id)
    else:
        await apply_legacy_access(db, user)
        access = create_access_token(user)
        refresh = create_refresh_token(user)

    _set_auth_cookies(response, access, refresh)
    await audit_svc.record(
        db,
        action="login",
        actor=user,
        entity_type="session",
        entity_id=user.id,
        meta={"email": user.email},
        ip=ip,
    )
    await db.commit()
    return TokenResponse(access_token=access, user=user_out(user))


@router.post("/refresh", response_model=TokenResponse)
async def refresh(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    # Hub and Sites may call credentialed refresh; exact Origins via COOKIE_CSRF_EXTRA_ORIGINS.
    try:
        assert_cookie_csrf(request, allow_hub=True)
    except HTTPException as exc:
        reason = "missing_origin" if exc.detail == "Missing Origin" else "origin_not_allowed"
        _log_refresh_rejection(request, reason)
        raise
    token = request.cookies.get(refresh_cookie_name())
    if not token:
        _log_refresh_rejection(request, "missing_refresh_cookie")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No refresh token")

    if settings.auth_server_sessions:
        session = await find_active_session_by_refresh(db, token)
        if session is None:
            # One-time compatibility window: exchange a still-valid JWT refresh token
            # issued before AUTH_SERVER_SESSIONS was enabled for an opaque session.
            # AUTH_ALLOW_LEGACY_REFRESH closes this import path at the end of rollout.
            if not settings.auth_allow_legacy_refresh:
                _log_refresh_rejection(request, "invalid_server_session_refresh")
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh")
            try:
                legacy_payload = decode_token(token, expected_type="refresh")
            except ValueError:
                _log_refresh_rejection(request, "invalid_server_session_refresh")
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid refresh",
                ) from None
            result = await db.execute(
                select(User).where(
                    User.id == legacy_payload.get("sub"),
                    User.deleted_at.is_(None),
                )
            )
            user = result.scalar_one_or_none()
            if user is None:
                _log_refresh_rejection(request, "refresh_user_unavailable")
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
            try:
                session, _legacy_refresh = await issue_session(
                    db,
                    user,
                    device_meta=_device_meta(request),
                    raw_refresh_token=token,
                )
            except IntegrityError:
                # Another concurrent request already consumed this legacy token.
                await db.rollback()
                _log_refresh_rejection(request, "legacy_refresh_already_exchanged")
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid refresh",
                ) from None
            except HTTPException:
                _log_refresh_rejection(request, "legacy_refresh_membership_unavailable")
                raise
        user = await db.get(User, session.user_id)
        if user is None or user.deleted_at is not None:
            _log_refresh_rejection(request, "refresh_user_unavailable")
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
        try:
            new_session, new_refresh = await rotate_session(
                db, session, device_meta=_device_meta(request)
            )
        except HTTPException as exc:
            if exc.status_code == status.HTTP_401_UNAUTHORIZED:
                _log_refresh_rejection(request, "refresh_rotation_conflict")
            raise
        await apply_session_context(db, user=user, session=new_session)
        access = create_access_token(user, sid=new_session.id)
        _set_auth_cookies(response, access, new_refresh)
        await db.commit()
        return TokenResponse(access_token=access, user=user_out(user))

    try:
        payload = decode_token(token, expected_type="refresh")
    except ValueError:
        _log_refresh_rejection(request, "invalid_jwt_refresh")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh") from None
    result = await db.execute(select(User).where(User.id == payload["sub"], User.deleted_at.is_(None)))
    user = result.scalar_one_or_none()
    if not user:
        _log_refresh_rejection(request, "refresh_user_unavailable")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    await apply_legacy_access(db, user)
    access = create_access_token(user)
    new_refresh = create_refresh_token(user)
    _set_auth_cookies(response, access, new_refresh)
    return TokenResponse(access_token=access, user=user_out(user))


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> dict:
    assert_cookie_csrf(request, allow_hub=True)
    actor: User | None = None
    token = request.cookies.get(access_cookie_name())
    if token:
        try:
            payload = decode_token(token, expected_type="access")
            result = await db.execute(
                select(User).where(User.id == payload.get("sub"), User.deleted_at.is_(None))
            )
            actor = result.scalar_one_or_none()
        except ValueError:
            actor = None

    if settings.auth_server_sessions:
        await revoke_by_refresh(db, request.cookies.get(refresh_cookie_name()))

    await audit_svc.record(
        db,
        action="logout",
        actor=actor,
        entity_type="session",
        entity_id=actor.id if actor else None,
        request=request,
    )
    await db.commit()
    kw = cookie_kwargs()
    response.delete_cookie(access_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    response.delete_cookie(refresh_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    return {"ok": True}


@router.post("/logout-all")
async def logout_all(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    assert_cookie_csrf(request, allow_hub=True)
    from app.services.identity.orgs import revoke_all_sessions

    n = await revoke_all_sessions(db, user)
    await audit_svc.record(
        db,
        action="logout_all",
        actor=user,
        entity_type="session",
        entity_id=user.id,
        meta={"revoked": n},
        request=request,
    )
    await db.commit()
    kw = cookie_kwargs()
    response.delete_cookie(access_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    response.delete_cookie(refresh_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    return {"ok": True, "revoked": n}


@router.post("/forgot-password")
async def forgot_password_endpoint(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict:
    from pydantic import BaseModel, EmailStr

    from app.services.identity.password_reset import forgot_password

    class Body(BaseModel):
        email: EmailStr

    body = Body.model_validate(await request.json())
    ip = audit_svc.client_ip(request) or "unknown"
    await enforce_rate_limit(
        db, f"forgot:{ip}", limit=5, window_sec=3600.0, request=request
    )
    result = await forgot_password(db, email=str(body.email))
    await db.commit()
    return result


@router.post("/reset-password")
async def reset_password_endpoint(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> dict:
    from pydantic import BaseModel, Field

    from app.services.identity.password_reset import reset_password

    class Body(BaseModel):
        token: str = Field(min_length=8, max_length=256)
        password: str = Field(min_length=8, max_length=128)

    assert_cookie_csrf(request)
    body = Body.model_validate(await request.json())
    ip = audit_svc.client_ip(request) or "unknown"
    await enforce_rate_limit(
        db, f"reset:{ip}", limit=10, window_sec=3600.0, request=request
    )
    user = await reset_password(db, token=body.token, new_password=body.password)
    await audit_svc.record(
        db,
        action="password_reset",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        ip=ip,
    )
    await db.commit()
    kw = cookie_kwargs()
    response.delete_cookie(access_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    response.delete_cookie(refresh_cookie_name(), **{k: v for k, v in kw.items() if k != "max_age"})
    return {"ok": True}


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)) -> UserOut:
    return user_out(user)


@router.get("/session-context")
async def session_context(
    request: Request,
    user: User = Depends(get_current_user),
) -> dict:
    """Read-only authoritative session context for Hub (and other consumers).

    Prefer Authorization: Bearer. Confirms user/org/membership/modules after the
    same verifier as get_current_user (including optional sid enforcement).
    """
    from app.tenant_gates import modules_for_org

    token = None
    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    if not token:
        token = request.cookies.get(access_cookie_name())

    sid = None
    if token:
        try:
            claims = decode_token(token, expected_type="access")
            raw_sid = claims.get("sid")
            if isinstance(raw_sid, str) and raw_sid.strip():
                sid = raw_sid.strip()
        except ValueError:
            sid = None

    modules = modules_for_org(
        user.modules if isinstance(user.modules, list) else [],
        org_id=user.org_id,
    )
    return {
        "sub": user.id,
        "email": user.email,
        "name": user.first_name or user.name or "",
        "role": user.role,
        "org_id": user.org_id,
        "modules": modules,
        "content_granted": "content" in modules,
        "sid": sid,
        "auth_server_sessions": settings.auth_server_sessions,
        "auth_enforce_access_session": settings.auth_enforce_access_session,
    }


@router.patch("/me", response_model=UserOut)
async def update_me(
    payload: MeUpdateIn,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    """Self-service: FIO/phone and optional password change. Not roles or modules."""
    changed: list[str] = []

    if payload.last_name is not None or payload.first_name is not None or payload.middle_name is not None:
        next_first = payload.first_name if payload.first_name is not None else user.first_name
        if not (next_first or "").strip():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Имя не может быть пустым")
        changed.extend(
            apply_fio(
                user,
                last_name=payload.last_name,
                first_name=payload.first_name,
                middle_name=payload.middle_name,
            )
        )

    if payload.phone is not None:
        phone = payload.phone.strip()
        if phone != user.phone:
            user.phone = phone
            changed.append("phone")

    password_changed = False
    if payload.password is not None:
        if not verify_password(payload.current_password or "", user.password_hash):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Неверный текущий пароль",
            )
        user.password_hash = hash_password(payload.password)
        password_changed = True
        changed.append("password")

    if not changed:
        return user_out(user)

    await audit_svc.record(
        db,
        action="update_profile",
        actor=user,
        entity_type="user",
        entity_id=user.id,
        meta={
            "email": user.email,
            "fields": changed,
            "password_changed": password_changed,
        },
        request=request,
    )

    # Keep JWT claims (name) in sync for Hub / Kanban SSO cookies
    if settings.auth_server_sessions:
        await revoke_by_refresh(db, request.cookies.get(refresh_cookie_name()))
        session, refresh = await issue_session(db, user, device_meta=_device_meta(request))
        access = create_access_token(user, sid=session.id)
    else:
        access = create_access_token(user)
        refresh = create_refresh_token(user)
    _set_auth_cookies(response, access, refresh)
    await db.commit()
    await db.refresh(user)
    if settings.auth_server_sessions:
        # refresh() reloads the shared row; put this device's org back.
        await apply_session_context(db, user=user, session=session)

    return user_out(user)


@router.get("/public-config", response_model=PublicConfig)
async def public_config() -> PublicConfig:
    from app.services.identity.mail import smtp_ready

    enabled = settings.auth_signup_enabled
    available = enabled and (smtp_ready() or not settings.is_production)
    return PublicConfig(
        iss=settings.issuer,
        cookie_domain=settings.cookie_domain,
        audiences=settings.audiences,
        access_cookie=access_cookie_name(),
        refresh_cookie=refresh_cookie_name(),
        demo_mode=settings.demo_mode,
        signup_enabled=enabled,
        signup_available=available,
        mcp_url=resource_url() if settings.mcp_enabled else None,
    )


@router.post("/cron/lifecycle")
async def auth_cron_lifecycle(
    db: AsyncSession = Depends(get_db),
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
) -> dict:
    from app.services.identity.lifecycle import run_lifecycle

    expected = (settings.auth_cron_secret or "").strip()
    if not expected:
        raise HTTPException(status_code=503, detail="AUTH_CRON_SECRET is not configured")
    if not x_cron_secret or x_cron_secret != expected:
        raise HTTPException(status_code=401, detail="Invalid cron secret")
    result = await run_lifecycle(db)
    await audit_svc.record(
        db,
        action="identity.lifecycle",
        org_id="wcb",
        meta={k: v for k, v in result.items() if k != "at"},
    )
    await db.commit()
    return {"ok": True, **result}
