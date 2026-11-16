"""Platform admin entitlements + client current readout."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import assert_wcb_org, get_current_user, require_roles
from app.models import (
    Offering,
    Organization,
    OrganizationEntitlement,
    OrganizationSubscription,
    User,
    Capability,
    OrganizationMembership,
)
from app.services import audit as audit_svc
from app.services.entitlements import catalog as catalog_svc
from app.services.entitlements import current as current_svc
from app.services.entitlements import materialize as mat_svc
from app.services.entitlements import offerings as offering_svc
from app.services.entitlements.resolution import organization_access, module_keys
from app.tenant_gates import module_blocked_for_org, RETIRED_MODULES

# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------


class CapabilityIn(BaseModel):
    key: str = Field(min_length=1, max_length=100)
    kind: str
    title: str = ""
    description: str = ""
    meta: dict[str, Any] = Field(default_factory=dict)


class CapabilityPatch(BaseModel):
    title: str | None = None
    description: str | None = None
    meta: dict[str, Any] | None = None


class CapabilityOut(BaseModel):
    key: str
    kind: str
    title: str
    description: str
    meta: dict[str, Any]

    model_config = {"from_attributes": True}


class OfferingItemIn(BaseModel):
    capability_key: str
    value_json: dict[str, Any] = Field(default_factory=lambda: {"enabled": True})


class OfferingCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str = ""
    status: str = "active"
    is_default_signup: bool = False
    items: list[OfferingItemIn] = Field(default_factory=list)


class OfferingPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    status: str | None = None
    items: list[OfferingItemIn] | None = None


class OfferingItemOut(BaseModel):
    id: str
    capability_key: str
    value_json: dict[str, Any]

    model_config = {"from_attributes": True}


class OfferingOut(BaseModel):
    id: str
    name: str
    status: str
    is_default_signup: bool
    description: str
    items: list[OfferingItemOut] = Field(default_factory=list)
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class SubscriptionPut(BaseModel):
    offering_id: str | None = None
    status: str = "active"


class SubscriptionOut(BaseModel):
    id: str
    organization_id: str
    offering_id: str | None
    status: str
    source: str

    model_config = {"from_attributes": True}


class OverridePut(BaseModel):
    value_json: dict[str, Any] = Field(default_factory=lambda: {"enabled": True})
    valid_until: datetime | None = None


class EntitlementRowOut(BaseModel):
    id: str
    capability_key: str
    value_json: dict[str, Any]
    source: str
    valid_until: datetime | None = None

    model_config = {"from_attributes": True}


class PlatformOrgOut(BaseModel):
    id: str
    slug: str | None
    name: str
    status: str
    entitlements_version: int
    subscription: SubscriptionOut | None = None


class OrgEntitlementsDetail(BaseModel):
    organization: PlatformOrgOut
    entitlements: list[EntitlementRowOut]
    effective: list[dict[str, Any]] = Field(default_factory=list)
    modules: list[str] = Field(default_factory=list)
    people: list[dict[str, Any]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Client router
# ---------------------------------------------------------------------------

client_router = APIRouter(prefix="/entitlements", tags=["entitlements"])


@client_router.get("/current")
async def entitlements_current(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await current_svc.get_current_entitlements(db, user)


# ---------------------------------------------------------------------------
# Platform router
# ---------------------------------------------------------------------------

platform_router = APIRouter(prefix="/platform", tags=["platform-entitlements"])


def _require_platform_admin(user: User) -> User:
    assert_wcb_org(user)
    return user


async def _offering_out(db: AsyncSession, offering: Offering) -> OfferingOut:
    offering_id = offering.id
    items = await offering_svc.offering_items(db, offering_id)
    # Refresh after bulk UPDATE may have expired attributes on the instance.
    await db.refresh(offering)
    return OfferingOut(
        id=offering.id,
        name=offering.name,
        status=offering.status,
        is_default_signup=offering.is_default_signup,
        description=offering.description,
        items=[OfferingItemOut.model_validate(i) for i in items],
        created_at=offering.created_at,
        updated_at=offering.updated_at,
    )


@platform_router.get("/identity-ops")
async def platform_identity_ops(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    _require_platform_admin(user)
    from app.services.identity.lifecycle import identity_ops_snapshot

    return await identity_ops_snapshot(db)


@platform_router.get("/capabilities", response_model=list[CapabilityOut])
async def platform_list_capabilities(
    kind: str | None = None,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[CapabilityOut]:
    _require_platform_admin(user)
    rows = await catalog_svc.list_capabilities(db, kind=kind)
    return [CapabilityOut.model_validate(r) for r in rows]


@platform_router.post("/capabilities", response_model=CapabilityOut, status_code=201)
async def platform_create_capability(
    body: CapabilityIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> CapabilityOut:
    _require_platform_admin(user)
    cap = await catalog_svc.create_capability(
        db,
        key=body.key,
        kind=body.kind,
        title=body.title,
        description=body.description,
        meta=body.meta,
    )
    await db.commit()
    return CapabilityOut.model_validate(cap)


@platform_router.patch("/capabilities/{key}", response_model=CapabilityOut)
async def platform_patch_capability(
    key: str,
    body: CapabilityPatch,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> CapabilityOut:
    _require_platform_admin(user)
    cap = await catalog_svc.patch_capability(
        db,
        key,
        title=body.title,
        description=body.description,
        meta=body.meta,
    )
    await db.commit()
    return CapabilityOut.model_validate(cap)


@platform_router.get("/offerings", response_model=list[OfferingOut])
async def platform_list_offerings(
    include_archived: bool = False,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[OfferingOut]:
    _require_platform_admin(user)
    rows = await offering_svc.list_offerings(db, include_archived=include_archived)
    return [await _offering_out(db, o) for o in rows]


@platform_router.post("/offerings", response_model=OfferingOut, status_code=201)
async def platform_create_offering(
    body: OfferingCreate,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> OfferingOut:
    _require_platform_admin(user)
    offering = await offering_svc.create_offering(
        db,
        name=body.name,
        description=body.description,
        status=body.status,
        is_default_signup=body.is_default_signup,
        items=[i.model_dump() for i in body.items],
    )
    if body.is_default_signup:
        await audit_svc.record(
            db,
            action="offering.set_default_signup",
            actor=user,
            org_id="wcb",
            entity_type="offering",
            entity_id=offering.id,
            meta={"name": offering.name},
            request=request,
        )
    await db.commit()
    return await _offering_out(db, offering)


@platform_router.get("/offerings/{offering_id}", response_model=OfferingOut)
async def platform_get_offering(
    offering_id: str,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> OfferingOut:
    _require_platform_admin(user)
    offering = await offering_svc.get_offering(db, offering_id)
    return await _offering_out(db, offering)


@platform_router.patch("/offerings/{offering_id}", response_model=OfferingOut)
async def platform_patch_offering(
    offering_id: str,
    body: OfferingPatch,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> OfferingOut:
    _require_platform_admin(user)
    offering = await offering_svc.patch_offering(
        db,
        offering_id,
        name=body.name,
        description=body.description,
        status=body.status,
        items=[i.model_dump() for i in body.items] if body.items is not None else None,
    )
    await audit_svc.record(db, actor=user, action="offering.update", org_id="wcb",
                           entity_type="offering", entity_id=offering.id,
                           meta={"composition_changed": body.items is not None})
    await db.commit()
    return await _offering_out(db, offering)


@platform_router.post("/offerings/{offering_id}/set-default-signup", response_model=OfferingOut)
async def platform_set_default_signup(
    offering_id: str,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> OfferingOut:
    _require_platform_admin(user)
    offering = await offering_svc.set_default_signup(db, offering_id)
    await audit_svc.record(
        db,
        action="offering.set_default_signup",
        actor=user,
        org_id="wcb",
        entity_type="offering",
        entity_id=offering.id,
        meta={"name": offering.name},
        request=request,
    )
    await db.commit()
    return await _offering_out(db, offering)


async def _platform_org_out(db: AsyncSession, org: Organization) -> PlatformOrgOut:
    sub = (
        await db.execute(
            select(OrganizationSubscription)
            .where(OrganizationSubscription.organization_id == org.id)
            .order_by(OrganizationSubscription.created_at.desc())
        )
    ).scalars().first()
    return PlatformOrgOut(
        id=org.id,
        slug=org.slug,
        name=org.name,
        status=org.status,
        entitlements_version=org.entitlements_version,
        subscription=SubscriptionOut.model_validate(sub) if sub else None,
    )


@platform_router.get("/organizations", response_model=list[PlatformOrgOut])
async def platform_list_organizations(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[PlatformOrgOut]:
    _require_platform_admin(user)
    orgs = list(
        (await db.execute(select(Organization).order_by(Organization.slug, Organization.name)))
        .scalars()
        .all()
    )
    return [await _platform_org_out(db, o) for o in orgs]


@platform_router.get("/organizations/{org_id}/entitlements", response_model=OrgEntitlementsDetail)
async def platform_org_entitlements(
    org_id: str,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> OrgEntitlementsDetail:
    _require_platform_admin(user)
    org = await db.get(Organization, org_id)
    if org is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organization not found")
    rows = list(
        (
            await db.execute(
                select(OrganizationEntitlement)
                .where(OrganizationEntitlement.organization_id == org.id)
                .order_by(OrganizationEntitlement.capability_key, OrganizationEntitlement.source)
            )
        )
        .scalars()
        .all()
    )
    _, effective = await organization_access(db, org)
    enabled_modules = module_keys(effective)
    known = {e["capability_key"] for e in effective}
    caps = (await db.execute(select(Capability).where(Capability.kind == "module"))).scalars().all()
    for cap in caps:
        if cap.key in known or cap.key in RETIRED_MODULES:
            continue
        blocked = module_blocked_for_org(cap.key, org.slug)
        effective.append({"capability_key": cap.key, "kind": cap.kind, "title": cap.title,
                          "source": None, "enabled": False, "value_json": {}, "valid_until": None,
                          "reason": "organization_restricted" if blocked else "not_in_plan"})
    members = (await db.execute(select(OrganizationMembership, User).join(
        User, User.id == OrganizationMembership.user_id
    ).where(OrganizationMembership.organization_id == org.id, OrganizationMembership.status == "active",
            User.deleted_at.is_(None)).order_by(User.name))).all()
    from app.routers.workspaces import configuration
    _, workspace_config = await configuration(db, org.slug)
    titles = {r.key: r.title for r in workspace_config.roles}
    people = []
    for membership, person in members:
        modules = await mat_svc.modules_for_membership(
            db, entitled=enabled_modules, slug=org.slug, membership=membership,
            prev_modules=person.modules if person.org_id == org.slug else [],
        )
        people.append({"id": person.id, "name": person.name, "role": membership.role,
                       "workspaces": [titles.get(k, k) for k in workspace_config.assignments.get(person.id, [])],
                       "modules": modules})
    return OrgEntitlementsDetail(
        organization=await _platform_org_out(db, org),
        entitlements=[EntitlementRowOut.model_validate(r) for r in rows],
        effective=sorted(effective, key=lambda e: (not e["enabled"], e["capability_key"])),
        modules=sorted(enabled_modules), people=people,
    )


@platform_router.put("/organizations/{org_id}/subscription", response_model=SubscriptionOut)
async def platform_put_subscription(
    org_id: str,
    body: SubscriptionPut,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> SubscriptionOut:
    _require_platform_admin(user)
    sub = await mat_svc.put_subscription(
        db,
        org_id,
        offering_id=body.offering_id,
        sub_status=body.status,
    )
    await audit_svc.record(
        db,
        action="organization.subscription_update",
        actor=user,
        org_id="wcb",
        entity_type="organization",
        entity_id=org_id,
        meta={"offering_id": body.offering_id, "status": body.status},
        request=request,
    )
    await db.commit()
    return SubscriptionOut.model_validate(sub)


@platform_router.put(
    "/organizations/{org_id}/overrides/{capability_key}",
    response_model=EntitlementRowOut,
)
async def platform_put_override(
    org_id: str,
    capability_key: str,
    body: OverridePut,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> EntitlementRowOut:
    _require_platform_admin(user)
    ent = await mat_svc.put_override(
        db,
        org_id,
        capability_key,
        value_json=body.value_json,
        valid_until=body.valid_until,
    )
    await audit_svc.record(
        db,
        action="organization.override_set",
        actor=user,
        org_id="wcb",
        entity_type="organization",
        entity_id=org_id,
        meta={"capability_key": capability_key},
        request=request,
    )
    await db.commit()
    return EntitlementRowOut.model_validate(ent)


@platform_router.delete(
    "/organizations/{org_id}/overrides/{capability_key}",
    status_code=204,
    response_class=Response,
)
async def platform_delete_override(
    org_id: str,
    capability_key: str,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    _require_platform_admin(user)
    await mat_svc.delete_override(db, org_id, capability_key)
    await audit_svc.record(
        db,
        action="organization.override_remove",
        actor=user,
        org_id="wcb",
        entity_type="organization",
        entity_id=org_id,
        meta={"capability_key": capability_key},
        request=request,
    )
    await db.commit()
    return Response(status_code=204)
