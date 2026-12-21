"""Office credentials for the MCP resource and its live access checks."""

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal, get_args

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import McpCredential, Organization, OrganizationMembership, User
from app.roles import is_admin_user_role
from app.routers.workspaces import current_workspace
from app.services.clients import access as clients_access
from app.session_context import apply_membership_context
from app.tenant_gates import modules_for_org

McpScope = Literal[
    "sites:catalog", "sites:edit", "sites:publish", "sites:leads", "sites:status", "sites:chats",
    "clients:read", "clients:write",
    "board:read", "board:write",
]
SUPPORTED_SCOPES = frozenset(get_args(McpScope))
TOKEN_PATTERN = re.compile(r"wcb_mcp_[A-Za-z0-9_-]{43}")


@dataclass(frozen=True)
class McpIdentity:
    credential: McpCredential
    user: User


async def available_scopes(db: AsyncSession, user: User) -> set[McpScope]:
    modules = modules_for_org(user.modules, org_id=user.org_id)
    scopes: set[McpScope] = set()
    if "sites" in modules and user.role == "admin":
        scopes.update((
            "sites:catalog", "sites:edit", "sites:publish",
            "sites:leads", "sites:status", "sites:chats",
        ))
    if "board" in modules:
        scopes.add("board:read")
        policy = await current_workspace(db, user)
        if policy.allows("board", "write") or (
            not policy.roles and (is_admin_user_role(user.role) or user.role == "manager")
        ):
            scopes.add("board:write")
    if "clients" in modules:
        try:
            access = await clients_access.load_access(db, user)
        except HTTPException as exc:
            if exc.status_code != 403:
                raise
        else:
            scopes.add("clients:read")
            if access.level != "read":
                scopes.add("clients:write")
    return scopes


async def current_membership(
    db: AsyncSession, user: User, organization_id: str | None = None,
) -> OrganizationMembership:
    organization = Organization.id == organization_id if organization_id else Organization.slug == user.org_id
    membership = await db.scalar(
        select(OrganizationMembership)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .where(
            organization,
            Organization.slug.is_not(None),
            Organization.status == "active",
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.status == "active",
        )
    )
    if membership is None:
        raise HTTPException(403, "Требуется активное членство в организации")
    return membership


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def new_credential(
    membership: OrganizationMembership, name: str, scopes: set[McpScope], expires_in_days: int,
    *, until_revoked: bool = False,
) -> tuple[McpCredential, str]:
    token = f"wcb_mcp_{secrets.token_urlsafe(32)}"
    credential = McpCredential(
        membership_id=membership.id,
        name=name,
        token_hash=_token_hash(token),
        scopes=sorted(scopes),
        expires_at=None if until_revoked else datetime.now(UTC) + timedelta(days=expires_in_days),
    )
    return credential, token


async def authenticate(db: AsyncSession, authorization: str) -> McpIdentity:
    scheme, _, token = authorization.partition(" ")
    unauthorized = HTTPException(401, "Недействительный MCP-токен", headers={"WWW-Authenticate": "Bearer"})
    if scheme.lower() != "bearer" or not TOKEN_PATTERN.fullmatch(token):
        raise unauthorized
    row = (
        await db.execute(
            select(McpCredential, OrganizationMembership, User)
            .join(OrganizationMembership, OrganizationMembership.id == McpCredential.membership_id)
            .join(User, User.id == OrganizationMembership.user_id)
            .where(
                McpCredential.token_hash == _token_hash(token),
                McpCredential.revoked_at.is_(None),
                or_(McpCredential.expires_at.is_(None), McpCredential.expires_at > datetime.now(UTC)),
                OrganizationMembership.status == "active",
                User.deleted_at.is_(None),
            )
        )
    ).one_or_none()
    if row is None:
        raise unauthorized
    credential, membership, user = row
    try:
        await apply_membership_context(
            db, user=user, organization_id=membership.organization_id, membership_id=membership.id
        )
    except HTTPException as exc:
        if exc.status_code == 401:
            raise unauthorized from None
        raise
    return McpIdentity(credential=credential, user=user)
