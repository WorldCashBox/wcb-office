from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.crypto import decrypt_secret, encrypt_secret
from app.database import get_db
from app.dependencies import can_see_secrets, get_current_user, require_roles
from app.models import Access, Counterparty, Resource, User
from app.schemas import (
    AccessIn,
    AccessOut,
    AccessSecretOut,
    CounterpartyIn,
    CounterpartyOut,
    ResourceIn,
    ResourceOut,
)

router = APIRouter(prefix="/knowledge", tags=["knowledge"])


def _access_out(row: Access, *, reveal: bool) -> AccessOut:
    return AccessOut(
        id=row.id,
        resource_id=row.resource_id,
        label=row.label,
        login=row.login,
        url=row.url,
        instructions=row.instructions,
        has_secret=bool(row.secret_encrypted),
        secret=decrypt_secret(row.secret_encrypted) if reveal and row.secret_encrypted else None,
        created_at=row.created_at,
    )


@router.get("/counterparties", response_model=list[CounterpartyOut])
async def list_counterparties(
    q: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[CounterpartyOut]:
    stmt = select(Counterparty).where(Counterparty.deleted_at.is_(None)).order_by(Counterparty.name)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Counterparty.name.ilike(like), Counterparty.notes.ilike(like)))
    rows = (await db.execute(stmt)).scalars().all()
    return [CounterpartyOut.model_validate(r) for r in rows]


@router.post("/counterparties", response_model=CounterpartyOut)
async def create_counterparty(
    payload: CounterpartyIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> CounterpartyOut:
    row = Counterparty(**payload.model_dump())
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return CounterpartyOut.model_validate(row)


@router.patch("/counterparties/{item_id}", response_model=CounterpartyOut)
async def update_counterparty(
    item_id: str,
    payload: CounterpartyIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> CounterpartyOut:
    row = await db.get(Counterparty, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    await db.commit()
    await db.refresh(row)
    return CounterpartyOut.model_validate(row)


@router.delete("/counterparties/{item_id}")
async def delete_counterparty(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Counterparty, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await db.commit()
    return {"ok": True}


@router.get("/resources", response_model=list[ResourceOut])
async def list_resources(
    q: str | None = None,
    ours: bool | None = None,
    counterparty_id: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ResourceOut]:
    stmt = select(Resource).where(Resource.deleted_at.is_(None)).order_by(Resource.name)
    if ours is not None:
        stmt = stmt.where(Resource.is_ours.is_(ours))
    if counterparty_id:
        stmt = stmt.where(Resource.counterparty_id == counterparty_id)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Resource.name.ilike(like), Resource.notes.ilike(like), Resource.url.ilike(like)))
    rows = (await db.execute(stmt)).scalars().all()
    return [ResourceOut.model_validate(r) for r in rows]


@router.post("/resources", response_model=ResourceOut)
async def create_resource(
    payload: ResourceIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ResourceOut:
    row = Resource(**payload.model_dump())
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return ResourceOut.model_validate(row)


@router.patch("/resources/{item_id}", response_model=ResourceOut)
async def update_resource(
    item_id: str,
    payload: ResourceIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ResourceOut:
    row = await db.get(Resource, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    await db.commit()
    await db.refresh(row)
    return ResourceOut.model_validate(row)


@router.delete("/resources/{item_id}")
async def delete_resource(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Resource, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await db.commit()
    return {"ok": True}


@router.get("/resources/{resource_id}/accesses", response_model=list[AccessOut])
async def list_accesses(
    resource_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[AccessOut]:
    stmt = (
        select(Access)
        .where(Access.resource_id == resource_id, Access.deleted_at.is_(None))
        .order_by(Access.label)
    )
    rows = (await db.execute(stmt)).scalars().all()
    reveal = can_see_secrets(user)
    return [_access_out(r, reveal=reveal) for r in rows]


@router.post("/accesses", response_model=AccessOut)
async def create_access(
    payload: AccessIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> AccessOut:
    row = Access(
        resource_id=payload.resource_id,
        label=payload.label,
        login=payload.login,
        secret_encrypted=encrypt_secret(payload.secret) if payload.secret else "",
        url=payload.url,
        instructions=payload.instructions,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _access_out(row, reveal=True)


@router.get("/accesses/{item_id}/secret", response_model=AccessSecretOut)
async def reveal_secret(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> AccessSecretOut:
    row = await db.get(Access, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    if not row.secret_encrypted:
        return AccessSecretOut(secret="")
    return AccessSecretOut(secret=decrypt_secret(row.secret_encrypted))


@router.delete("/accesses/{item_id}")
async def delete_access(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Access, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await db.commit()
    return {"ok": True}
