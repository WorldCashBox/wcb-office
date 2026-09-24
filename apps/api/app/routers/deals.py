"""Deals mini-CRM — list/update with own-vs-all amount visibility."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_modules
from app.models import Deal, User, UserRole

router = APIRouter(
    prefix="/deals",
    tags=["deals"],
    dependencies=[Depends(require_modules("deals"))],
)

STAGES = frozenset({"new", "talk", "proposal", "won", "lost"})


class DealOut(BaseModel):
    id: str
    title: str
    client: str
    amount: float
    stage: str
    owner_id: str
    owner_name: str = ""

    model_config = {"from_attributes": True}


class DealPatchIn(BaseModel):
    stage: str | None = None
    title: str | None = Field(default=None, max_length=255)
    client: str | None = Field(default=None, max_length=255)
    amount: float | None = None


class DealCreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    client: str = Field(default="", max_length=255)
    amount: float = 0
    stage: str = "new"


def _can_see_all(user: User) -> bool:
    return user.role == UserRole.ADMIN.value


@router.get("", response_model=list[DealOut])
async def list_deals(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[DealOut]:
    q = select(Deal).where(Deal.deleted_at.is_(None), Deal.org_id == user.org_id)
    if not _can_see_all(user):
        q = q.where(Deal.owner_id == user.id)
    q = q.order_by(Deal.created_at.desc())
    rows = (await db.execute(q)).scalars().all()

    owner_ids = {d.owner_id for d in rows}
    owners: dict[str, str] = {}
    if owner_ids:
        ou = (
            await db.execute(select(User.id, User.name).where(User.id.in_(owner_ids)))
        ).all()
        owners = {uid: name for uid, name in ou}

    return [
        DealOut(
            id=d.id,
            title=d.title,
            client=d.client,
            amount=d.amount,
            stage=d.stage,
            owner_id=d.owner_id,
            owner_name=owners.get(d.owner_id, ""),
        )
        for d in rows
    ]


@router.post("", response_model=DealOut, status_code=status.HTTP_201_CREATED)
async def create_deal(
    payload: DealCreateIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DealOut:
    stage = payload.stage if payload.stage in STAGES else "new"
    deal = Deal(
        org_id=user.org_id,
        title=payload.title.strip(),
        client=payload.client.strip(),
        amount=float(payload.amount or 0),
        stage=stage,
        owner_id=user.id,
    )
    db.add(deal)
    await db.commit()
    await db.refresh(deal)
    return DealOut(
        id=deal.id,
        title=deal.title,
        client=deal.client,
        amount=deal.amount,
        stage=deal.stage,
        owner_id=deal.owner_id,
        owner_name=user.name,
    )


@router.patch("/{deal_id}", response_model=DealOut)
async def patch_deal(
    deal_id: str,
    payload: DealPatchIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DealOut:
    deal = (
        await db.execute(
            select(Deal).where(
                Deal.id == deal_id,
                Deal.deleted_at.is_(None),
                Deal.org_id == user.org_id,
            )
        )
    ).scalar_one_or_none()
    if not deal:
        raise HTTPException(status_code=404, detail="Deal not found")
    if not _can_see_all(user) and deal.owner_id != user.id:
        raise HTTPException(status_code=403, detail="Not your deal")

    if payload.stage is not None:
        if payload.stage not in STAGES:
            raise HTTPException(status_code=400, detail="Invalid stage")
        deal.stage = payload.stage
    if payload.title is not None:
        deal.title = payload.title.strip()
    if payload.client is not None:
        deal.client = payload.client.strip()
    if payload.amount is not None:
        deal.amount = float(payload.amount)

    await db.commit()
    await db.refresh(deal)
    owner_name = user.name
    if deal.owner_id != user.id:
        o = (
            await db.execute(select(User.name).where(User.id == deal.owner_id))
        ).scalar_one_or_none()
        owner_name = o or ""
    return DealOut(
        id=deal.id,
        title=deal.title,
        client=deal.client,
        amount=deal.amount,
        stage=deal.stage,
        owner_id=deal.owner_id,
        owner_name=owner_name,
    )
