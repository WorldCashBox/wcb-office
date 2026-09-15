"""Platform site registry API — tenant-scoped identity for WCB Sites CMS."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_modules, require_roles
from app.models import User
from app.schemas import PlatformSiteCreate, PlatformSiteOut, PlatformSitePatch
from app.services import audit as audit_svc
from app.services import platform_sites as sites_svc
from app.services.platform_sites import PlatformSiteError

router = APIRouter(
    prefix="/platform/sites",
    tags=["platform-sites"],
    dependencies=[Depends(require_modules("sites"))],
)


def _http_from_svc(exc: PlatformSiteError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _org_id(user: User) -> str:
    try:
        return sites_svc.require_org_id(user)
    except PlatformSiteError as exc:
        raise _http_from_svc(exc) from None


def _to_out(row) -> PlatformSiteOut:
    return PlatformSiteOut.model_validate(row)


@router.get("", response_model=list[PlatformSiteOut])
async def list_sites(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[PlatformSiteOut]:
    org_id = _org_id(user)
    rows = await sites_svc.list_sites_for_org(db, org_id=org_id)
    return [_to_out(r) for r in rows]


@router.get("/{site_key}", response_model=PlatformSiteOut)
async def get_site(
    site_key: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> PlatformSiteOut:
    org_id = _org_id(user)
    try:
        key = sites_svc.validate_site_key(site_key)
    except PlatformSiteError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found") from None
    row = await sites_svc.get_site_for_org(db, org_id=org_id, site_key=key)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")
    return _to_out(row)


@router.post("", response_model=PlatformSiteOut, status_code=status.HTTP_201_CREATED)
async def create_site(
    body: PlatformSiteCreate,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> PlatformSiteOut:
    # require_roles does not enforce module; router-level require_modules already did via dependencies.
    org_id = _org_id(user)
    try:
        row = sites_svc.apply_create(
            org_id=org_id,
            site_key=body.site_key,
            name=body.name,
            origins=body.origins,
            active=body.active,
        )
    except PlatformSiteError as exc:
        raise _http_from_svc(exc) from None

    db.add(row)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="site_key_conflict",
        ) from None

    await audit_svc.record(
        db,
        action="platform_site.create",
        actor=user,
        entity_type="platform_site",
        entity_id=row.id,
        meta={
            "site_key": row.site_key,
            "registry_version": row.registry_version,
            "active": row.active,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(row)
    return _to_out(row)


@router.patch("/{site_key}", response_model=PlatformSiteOut)
async def patch_site(
    site_key: str,
    body: PlatformSitePatch,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> PlatformSiteOut:
    org_id = _org_id(user)
    try:
        key = sites_svc.validate_site_key(site_key)
    except PlatformSiteError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found") from None

    # Row lock makes optimistic concurrency race-safe for concurrent PATCH.
    row = await sites_svc.get_site_for_org(db, org_id=org_id, site_key=key, for_update=True)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Site not found")

    prev_version = row.registry_version
    try:
        changed = sites_svc.apply_patch(
            row,
            base_registry_version=body.base_registry_version,
            name=body.name,
            origins=body.origins,
            active=body.active,
        )
    except PlatformSiteError as exc:
        raise _http_from_svc(exc) from None

    if changed:
        await audit_svc.record(
            db,
            action="platform_site.update",
            actor=user,
            entity_type="platform_site",
            entity_id=row.id,
            meta={
                "site_key": row.site_key,
                "base_registry_version": prev_version,
                "registry_version": row.registry_version,
                "active": row.active,
            },
            request=request,
        )
        await db.commit()
        await db.refresh(row)
    return _to_out(row)
