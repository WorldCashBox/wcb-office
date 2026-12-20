"""Manage the signed-in employee's own MCP connections."""

from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user
from app.models import McpCredential, Organization, User
from app.services import audit, mcp_access
from app.services.mcp_access import McpScope
from app.session_context import apply_membership_context
from app.sessions import assert_cookie_csrf

router = APIRouter(prefix="/mcp-credentials", tags=["mcp-credentials"])


class CredentialCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    scopes: set[McpScope] = Field(min_length=1)
    expires_in_days: int = Field(default=30, ge=1, le=90)
    until_revoked: bool = Field(default=False, strict=True)
    organization_id: UUID | None = None
    account_id: UUID | None = None


class CredentialOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    scopes: list[McpScope]
    created_at: datetime
    expires_at: datetime | None
    revoked_at: datetime | None

    @field_validator("scopes", mode="before")
    @classmethod
    def supported_scopes(cls, scopes):
        # Older credentials may still contain retired permissions in JSON.
        return [s for s in scopes if s in mcp_access.SUPPORTED_SCOPES]


class CredentialCreated(CredentialOut):
    token: str


@router.get("/permissions")
async def permissions(
    organization_id: UUID, response: Response,
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    membership = await mcp_access.current_membership(db, user, str(organization_id))
    await apply_membership_context(
        db, user=user, organization_id=membership.organization_id, membership_id=membership.id
    )
    response.headers["Cache-Control"] = "no-store"
    return {"account_id": user.id, "scopes": sorted(await mcp_access.available_scopes(db, user))}


@router.get("", response_model=list[CredentialOut])
async def list_credentials(
    response: Response,
    organization_id: UUID | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    membership = await mcp_access.current_membership(db, user, str(organization_id) if organization_id else None)
    response.headers["Cache-Control"] = "no-store"
    return (
        await db.scalars(
            select(McpCredential)
            .where(McpCredential.membership_id == membership.id)
            .order_by(McpCredential.created_at.desc(), McpCredential.id)
        )
    ).all()


@router.post("", response_model=CredentialCreated, status_code=201)
async def create_credential(
    body: CredentialCreate,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    assert_cookie_csrf(request)
    if body.account_id and str(body.account_id) != user.id:
        raise HTTPException(409, "Аккаунт изменился. Обновите страницу.")
    membership = await mcp_access.current_membership(
        db, user, str(body.organization_id) if body.organization_id else None
    )
    # Read the active membership even when the ordinary Office session uses legacy claims.
    await apply_membership_context(
        db, user=user, organization_id=membership.organization_id, membership_id=membership.id
    )
    if not body.scopes <= await mcp_access.available_scopes(db, user):
        raise HTTPException(403, "Запрошенные права недоступны")
    credential, token = mcp_access.new_credential(
        membership, body.name, body.scopes, body.expires_in_days, until_revoked=body.until_revoked,
    )
    db.add(credential)
    await db.flush()
    await audit.record(
        db, actor=user, action="mcp.credential_created", entity_type="mcp_credential",
        entity_id=credential.id, meta={"scopes": credential.scopes, "until_revoked": body.until_revoked}, request=request,
    )
    result = CredentialCreated(**CredentialOut.model_validate(credential).model_dump(), token=token)
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return result


@router.delete("/{credential_id}", status_code=204)
async def revoke_credential(
    credential_id: UUID,
    request: Request,
    organization_id: UUID | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    assert_cookie_csrf(request)
    membership = await mcp_access.current_membership(db, user, str(organization_id) if organization_id else None)
    target = select(McpCredential.id).where(
        McpCredential.id == str(credential_id), McpCredential.membership_id == membership.id
    )
    changed = await db.scalar(
        update(McpCredential)
        .where(McpCredential.id.in_(target), McpCredential.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
        .returning(McpCredential.id)
    )
    if changed:
        org_slug = await db.scalar(select(Organization.slug).where(Organization.id == membership.organization_id))
        await audit.record(
            db, actor=user, org_id=org_slug, action="mcp.credential_revoked", entity_type="mcp_credential",
            entity_id=changed, request=request,
        )
        await db.commit()
    elif await db.scalar(target) is None:
        raise HTTPException(404, "Подключение не найдено")
    return Response(status_code=204)
