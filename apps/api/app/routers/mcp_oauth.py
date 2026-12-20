"""MCP discovery and the Office consent flow for public OAuth clients."""

import base64
import hashlib
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from urllib.parse import SplitResult, parse_qsl, urlencode, urlsplit, urlunsplit
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.mcp_urls import OAUTH_PATH, RESOURCE_METADATA_PATH, SERVER_METADATA_PATH, oauth_issuer, resource_url
from app.models import McpOAuthClient, McpOAuthRequest, OrganizationMembership, User
from app.rate_limit_http import enforce_rate_limit
from app.services import audit, mcp_access
from app.services.identity.orgs import list_user_organizations
from app.services.mcp_access import McpScope
from app.session_context import apply_membership_context, project_device_context
from app.sessions import cookie_csrf_allowed_origins, normalize_origin

router = APIRouter(tags=["mcp-oauth"])
SCOPES = mcp_access.SUPPORTED_SCOPES
ACCESS_DAYS = 30
PRIVATE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
LOOPBACK = {"127.0.0.1", "::1", "localhost"}
CALLBACK_PARAMS = {"code", "state", "error", "error_description", "error_uri", "iss"}
UNRESERVED = re.compile(r"[A-Za-z0-9._~-]{43,128}")
CHALLENGE = re.compile(r"[A-Za-z0-9_-]{43}")


class Registration(BaseModel):
    client_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)] = "MCP"
    redirect_uris: list[Annotated[str, StringConstraints(min_length=1, max_length=2048)]] = Field(
        min_length=1, max_length=8
    )
    token_endpoint_auth_method: str = "none"


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    account_id: UUID
    action: Literal["allow", "deny"]
    until_revoked: bool = Field(default=False, strict=True)
    organization_id: UUID | None = None
    scopes: set[McpScope] = Field(default_factory=set, max_length=len(SCOPES))


def _oauth_error(error: str, description: str) -> JSONResponse:
    return JSONResponse({"error": error, "error_description": description}, status_code=400, headers=PRIVATE)


def _callback_uri(value: str) -> SplitResult | None:
    if not value.isascii() or any(ord(char) <= 32 or ord(char) == 127 for char in value) or "\\" in value:
        return None
    try:
        uri = urlsplit(value)
        uri.port  # Enforce a valid port.
        host = uri.hostname
    except ValueError:
        return None
    if (
        not host or uri.username is not None or "#" in value
        or not re.fullmatch(r"[a-z0-9.:-]+", host)
        or (uri.scheme != "https" and (uri.scheme != "http" or host not in LOOPBACK))
        or any(key in CALLBACK_PARAMS for key, _ in parse_qsl(uri.query, keep_blank_values=True))
    ):
        return None
    return uri


def _registered_redirect(value: str, registered: list[str]) -> bool:
    given = _callback_uri(value)
    if given is None:
        return False
    if value in registered:
        return True
    # Native clients can choose an available port on a registered IP loopback redirect.
    if given.scheme != "http" or given.hostname not in {"127.0.0.1", "::1"}:
        return False
    for candidate in registered:
        uri = urlsplit(candidate)
        if (uri.scheme, uri.hostname, uri.path, uri.query) == (given.scheme, given.hostname, given.path, given.query):
            return True
    return False


def _callback(redirect_uri: str, state: str | None, **result: str) -> str:
    uri = urlsplit(redirect_uri)
    params = {**result, "iss": oauth_issuer()}
    if state is not None:
        params["state"] = state
    query = "&".join(filter(None, (uri.query, urlencode(params))))
    return urlunsplit(uri._replace(query=query))


def _uuid(value: str | None) -> str | None:
    if value:
        try:
            return str(UUID(value))
        except ValueError:
            pass
    return None


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


async def _limit(db: AsyncSession, request: Request, bucket: str, limit: int) -> None:
    # Use the ASGI peer address, including proxy headers only from Uvicorn's trusted proxies.
    ip = request.client.host if request.client else "unknown"
    await enforce_rate_limit(db, f"mcp_oauth_{bucket}:{ip}", limit=limit, window_sec=60, request=request)


@router.get(RESOURCE_METADATA_PATH)
async def resource_metadata():
    return {
        "resource": resource_url(),
        "authorization_servers": [oauth_issuer()],
        "bearer_methods_supported": ["header"],
        "scopes_supported": sorted(SCOPES),
    }


@router.get(SERVER_METADATA_PATH)
async def server_metadata():
    issuer = oauth_issuer()
    return {
        "issuer": issuer,
        "authorization_endpoint": f"{issuer}/authorize",
        "token_endpoint": f"{issuer}/token",
        "registration_endpoint": f"{issuer}/register",
        "authorization_response_iss_parameter_supported": True,
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code"],
        "token_endpoint_auth_methods_supported": ["none"],
        "code_challenge_methods_supported": ["S256"],
        "scopes_supported": sorted(SCOPES),
    }


@router.post(f"{OAUTH_PATH}/register")
async def register(body: Registration, request: Request, db: AsyncSession = Depends(get_db)):
    if body.token_endpoint_auth_method != "none":
        return _oauth_error("invalid_client_metadata", "Only public clients are supported")
    if any(_callback_uri(uri) is None for uri in body.redirect_uris):
        return _oauth_error("invalid_redirect_uri", "A valid HTTPS or HTTP loopback redirect URI is required")
    if not body.client_name.isprintable():
        return _oauth_error("invalid_client_metadata", "Invalid client name")
    await _limit(db, request, "register", 30)
    client = McpOAuthClient(name=body.client_name, redirect_uris=body.redirect_uris)
    db.add(client)
    await db.flush()
    result = {
        "client_id": client.id,
        "client_name": client.name,
        "redirect_uris": client.redirect_uris,
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code"],
        "response_types": ["code"],
    }
    await db.commit()
    return JSONResponse(result, status_code=201, headers=PRIVATE)


@router.get(f"{OAUTH_PATH}/authorize")
async def authorize(request: Request, db: AsyncSession = Depends(get_db)):
    params = request.query_params
    client_id = _uuid(params.get("client_id"))
    redirect_uri = params.get("redirect_uri", "")
    state = params.get("state")
    if any(len(params.getlist(key)) != 1 for key in params):
        return _oauth_error("invalid_request", "Invalid authorization parameters")
    if state is not None and (len(state) > 1024 or (state and not state.isprintable())):
        return _oauth_error("invalid_request", "Invalid authorization parameters")
    client = await db.get(McpOAuthClient, client_id) if client_id else None
    if client is None or len(redirect_uri) > 2048 or not _registered_redirect(redirect_uri, client.redirect_uris):
        return _oauth_error("invalid_request", "Client or redirect URI is not registered")

    def reject(error: str, description: str) -> RedirectResponse:
        return RedirectResponse(_callback(redirect_uri, state, error=error, error_description=description),
                                status_code=303, headers=PRIVATE)

    if params.get("response_type") != "code":
        return reject("unsupported_response_type", "Use the authorization code flow")
    if params.get("resource", resource_url()) != resource_url():
        return reject("invalid_target", "The requested resource is not Office MCP")
    challenge = params.get("code_challenge", "")
    if params.get("code_challenge_method") != "S256" or not CHALLENGE.fullmatch(challenge):
        return reject("invalid_request", "S256 PKCE is required")
    requested = set(params.get("scope", "").split())
    if not requested <= SCOPES:
        return reject("invalid_scope", "Unknown Office MCP scope")

    await _limit(db, request, "authorize", 60)
    pending = McpOAuthRequest(
        client_id=client.id, redirect_uri=redirect_uri, state=state, challenge=challenge,
        requested_scopes=sorted(requested), expires_at=datetime.now(UTC) + timedelta(minutes=15),
    )
    db.add(pending)
    await db.flush()
    destination = f"/mcp/authorize?request={pending.id}"
    await db.commit()
    return RedirectResponse(destination, status_code=303, headers=PRIVATE)


def _pending(request_id: UUID):
    return (
        McpOAuthRequest.id == str(request_id),
        McpOAuthRequest.expires_at > datetime.now(UTC),
        McpOAuthRequest.code_hash.is_(None),
    )


def _expired() -> HTTPException:
    return HTTPException(410, "Запрос на подключение истёк. Запустите вход в Office из приложения ещё раз.")


@router.get(f"{OAUTH_PATH}/consent/{{request_id}}")
async def consent(
    request_id: UUID, response: Response,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    row = (await db.execute(
        select(McpOAuthRequest, McpOAuthClient)
        .join(McpOAuthClient, McpOAuthClient.id == McpOAuthRequest.client_id)
        .where(*_pending(request_id))
    )).one_or_none()
    if row is None:
        raise _expired()
    pending, client = row
    allowed = set(pending.requested_scopes) or SCOPES
    org_slug, role, modules = user.org_id, user.role, user.modules
    organizations = []
    for org, membership in await list_user_organizations(db, user):
        if not org.slug:
            continue
        await apply_membership_context(db, user=user, organization_id=org.id, membership_id=membership.id)
        scopes = sorted(allowed & await mcp_access.available_scopes(db, user))
        organizations.append({"id": org.id, "name": org.name, "is_current": org.slug == org_slug, "scopes": scopes})
        project_device_context(user, org_slug=org_slug, role=role, modules=modules)
    response.headers.update(PRIVATE)
    return {
        "account_id": user.id, "account_email": user.email, "client_name": client.name,
        "callback_host": urlsplit(pending.redirect_uri).netloc, "organizations": organizations,
        "access_days": ACCESS_DAYS,
    }


@router.post(f"{OAUTH_PATH}/consent/{{request_id}}")
async def decide(
    request_id: UUID, body: Decision, request: Request, response: Response,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    if normalize_origin(request.headers.get("origin", "")) not in cookie_csrf_allowed_origins(allow_hub=False):
        raise HTTPException(403, "Подтвердите подключение в Office")
    if str(body.account_id) != user.id:
        raise HTTPException(409, "Аккаунт изменился. Обновите страницу и проверьте права.")
    pending = await db.scalar(select(McpOAuthRequest).where(*_pending(request_id)))
    if pending is None:
        raise _expired()
    if body.action == "deny":
        change = delete(McpOAuthRequest).where(*_pending(request_id))
        destination = _callback(pending.redirect_uri, pending.state, error="access_denied")
    else:
        if not body.organization_id or not body.scopes:
            raise HTTPException(400, "Выберите организацию и хотя бы одно разрешение")
        membership = await mcp_access.current_membership(db, user, str(body.organization_id))
        await apply_membership_context(
            db, user=user, organization_id=membership.organization_id, membership_id=membership.id
        )
        requested = set(pending.requested_scopes) or SCOPES
        available = await mcp_access.available_scopes(db, user)
        if not body.scopes <= requested & available:
            raise HTTPException(403, "Запрошенные права недоступны. Обновите страницу.")
        code = secrets.token_urlsafe(32)
        change = update(McpOAuthRequest).where(*_pending(request_id)).values(
            code_hash=_digest(code), granted_scopes=sorted(body.scopes), membership_id=membership.id,
            until_revoked=body.until_revoked,
            expires_at=datetime.now(UTC) + timedelta(minutes=2),
        )
        destination = _callback(pending.redirect_uri, pending.state, code=code)
    if not await db.scalar(change.returning(McpOAuthRequest.id).execution_options(synchronize_session=False)):
        raise _expired()
    await db.commit()
    response.headers.update(PRIVATE)
    return {"redirect_to": destination}


@router.post(f"{OAUTH_PATH}/token")
async def token(request: Request, db: AsyncSession = Depends(get_db)):
    if request.headers.get("content-type", "").split(";")[0] != "application/x-www-form-urlencoded":
        return _oauth_error("invalid_request", "Use a form-encoded token request")
    params = await request.form()
    if any(len(params.getlist(key)) != 1 for key in params):
        return _oauth_error("invalid_request", "Invalid token parameters")
    if params.get("grant_type") != "authorization_code":
        return _oauth_error("unsupported_grant_type", "Use the authorization code flow")
    if params.get("resource", resource_url()) != resource_url():
        return _oauth_error("invalid_target", "The requested resource is not Office MCP")
    client_id = _uuid(params.get("client_id"))
    code = params.get("code", "")
    verifier = params.get("code_verifier", "")
    redirect_uri = params.get("redirect_uri", "")
    if not client_id or not CHALLENGE.fullmatch(code) or not UNRESERVED.fullmatch(verifier) or len(redirect_uri) > 2048:
        return _oauth_error("invalid_grant", "Invalid or expired authorization code")
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")
    now = datetime.now(UTC)
    pending = await db.scalar(
        delete(McpOAuthRequest).where(
            McpOAuthRequest.code_hash == _digest(code), McpOAuthRequest.client_id == client_id,
            McpOAuthRequest.redirect_uri == redirect_uri, McpOAuthRequest.challenge == challenge,
            McpOAuthRequest.expires_at > now,
        ).returning(McpOAuthRequest)
    )
    if pending is None:
        return _oauth_error("invalid_grant", "Invalid or expired authorization code")
    membership = await db.get(OrganizationMembership, pending.membership_id)
    user = await db.get(User, membership.user_id) if membership else None
    if user is None or user.deleted_at is not None:
        return _oauth_error("invalid_grant", "Office account is unavailable")
    try:
        await apply_membership_context(
            db, user=user, organization_id=membership.organization_id, membership_id=membership.id
        )
    except HTTPException as exc:
        if exc.status_code != 401:
            raise
        return _oauth_error("invalid_grant", "Office membership is unavailable")
    scopes = set(pending.granted_scopes or ())
    if not scopes or not scopes <= await mcp_access.available_scopes(db, user):
        return _oauth_error("invalid_grant", "Office permissions have changed")
    client = await db.get(McpOAuthClient, client_id)
    credential, access_token = mcp_access.new_credential(
        membership, client.name, scopes, ACCESS_DAYS, until_revoked=pending.until_revoked,
    )
    db.add(credential)
    await db.flush()
    await audit.record(
        db, actor=user, action="mcp.credential_created", entity_type="mcp_credential",
        entity_id=credential.id, meta={"scopes": credential.scopes, "method": "oauth",
                                       "until_revoked": pending.until_revoked}, request=request,
    )
    await db.commit()
    return JSONResponse({
        "access_token": access_token, "token_type": "Bearer",
        **({} if pending.until_revoked else {"expires_in": ACCESS_DAYS * 86400}),
        "scope": " ".join(sorted(scopes)),
    }, headers={**PRIVATE, "Pragma": "no-cache"})
