from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import require_modules, require_org_slug
from app.models import Client, ClientEquipment, Product, User
from app.routers.clients import TASK_ID, CardLookup, TasksUnavailable, card_lookup
from app.services.clients import access as client_access
from app.services.products import require_active_product

router = APIRouter(prefix="/products", tags=["products"])


class TaskItemIn(BaseModel):
    productId: UUID | None = None
    equipmentId: UUID | None = None
    clientId: UUID | None = None
    taskId: str | None = Field(default=None, pattern=TASK_ID)


@router.get("")
async def list_products(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(require_modules("products", "clients", "board")),
    db: AsyncSession = Depends(get_db),
):
    query = select(Product).where(
        Product.org_id == require_org_slug(user), Product.archived_at.is_(None)
    )
    for word in q.split():
        query = query.where(
            or_(
                Product.name.icontains(word, autoescape=True),
                Product.code.icontains(word, autoescape=True),
                Product.sbis_id.icontains(word, autoescape=True),
                Product.variant.icontains(word, autoescape=True),
            )
        )
    rows = (
        await db.scalars(
            query.order_by(Product.name, Product.id).offset(offset).limit(limit + 1)
        )
    ).all()
    return {
        "items": [
            {"id": row.id, "name": row.name, "code": row.code, "variant": row.variant}
            for row in rows[:limit]
        ],
        "has_more": len(rows) > limit,
    }


async def _may_read_client(request, db, user, org_id, client_id, task_id, lookup):
    try:
        access = await client_access.load_access(db, user)
    except HTTPException as exc:
        if exc.status_code != 403:
            raise
    else:
        if await db.scalar(
            select(Client.id).where(Client.id == client_id, access.clause())
        ):
            return True
    if task_id is None:
        return False
    try:
        link = await lookup(request, user, task_id, db)
    except TasksUnavailable:
        raise HTTPException(503, "Не удалось проверить доступ к заявке") from None
    if (
        not link
        or link.get("client_id") != client_id
        or link.get("is_assignee") is not True
    ):
        return False
    return bool(
        await db.scalar(
            select(Client.id).where(
                Client.id == client_id,
                Client.org_id == org_id,
                Client.deleted_at.is_(None),
            )
        )
    )


@router.post("/task-link-check")
async def task_link_check(
    payload: TaskItemIn,
    request: Request,
    user: User = Depends(require_modules("board")),
    db: AsyncSession = Depends(get_db),
    lookup: CardLookup = Depends(card_lookup),
):
    org_id = require_org_slug(user)
    if payload.productId and not payload.equipmentId:
        product = await require_active_product(db, org_id, str(payload.productId))
        return {
            "productId": product.id,
            "equipmentId": None,
            "label": " / ".join(
                part for part in (product.name, product.variant) if part
            ),
        }
    if not payload.equipmentId or payload.productId or not payload.clientId:
        raise HTTPException(400, "Выберите товар или оборудование клиента")
    client_id = str(payload.clientId)
    if not await _may_read_client(
        request, db, user, org_id, client_id, payload.taskId, lookup
    ):
        raise HTTPException(404, "Оборудование не найдено")
    equipment = await db.scalar(
        select(ClientEquipment).where(
            ClientEquipment.id == str(payload.equipmentId),
            ClientEquipment.org_id == org_id,
            ClientEquipment.client_id == client_id,
            ClientEquipment.deleted_at.is_(None),
        )
    )
    if equipment is None:
        raise HTTPException(404, "Оборудование не найдено")
    return {
        "productId": equipment.product_id,
        "equipmentId": equipment.id,
        "label": "Оборудование клиента",
    }
