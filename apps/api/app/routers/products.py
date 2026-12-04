import re

from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from jose import jwt
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import assert_wcb_org, require_modules, require_org_slug
from app.security import ALGORITHM
from app.models import Client, ClientEquipment, Product, User
from app.routers.clients import TASK_ID, CardLookup, TasksUnavailable, card_lookup
from app.services.clients import access as client_access
from app.services.products import require_active_product

router = APIRouter(prefix="/products", tags=["products"])


PRODUCT_KEY = r"[A-Za-z0-9._:-]+"
CATALOG_EDITOR_READ = re.compile(
    rf"(?:products(?:/{PRODUCT_KEY})?|catalog/taxonomy|media)"
)
CATALOG_EDITOR_WRITE = re.compile(
    rf"(?:products(?:/{PRODUCT_KEY}/(?:revisions|archive)|/sbis-import)?"
    r"|catalog/taxonomy/revisions|media/catalog-upload)"
)
CATALOG_EDIT_ROLES = frozenset({"manager", "admin", "integrator"})


@router.api_route("/editor/{path:path}", methods=["GET", "POST"])
async def catalog_editor(
    path: str,
    request: Request,
    user: User = Depends(require_modules("products")),
):
    assert_wcb_org(user)
    write = request.method == "POST"
    can_edit = user.role in CATALOG_EDIT_ROLES
    if not (CATALOG_EDITOR_WRITE if write else CATALOG_EDITOR_READ).fullmatch(path):
        raise HTTPException(404, "Раздел каталога не найден")
    if any(segment in (".", "..") for segment in path.split("/")):
        raise HTTPException(404, "Раздел каталога не найден")
    if (write or path == "products/sbis-import") and not can_edit:
        raise HTTPException(403, "Недостаточно прав для изменения каталога")
    base = settings.catalog_directory_url.rstrip("/")
    if not base:
        raise HTTPException(503, "Редактор каталога недоступен")
    upload = path == "media/catalog-upload"
    content_type = request.headers.get("content-type", "").split(";")[0]
    allowed_types = {"image/jpeg", "image/png", "image/webp", "image/gif"} if upload else {"application/json"}
    if write and content_type not in allowed_types:
        raise HTTPException(415, "Выберите файл JPG, PNG, WebP или GIF" if upload else "Ожидается JSON")
    if upload and not 1 <= len(request.query_params.get("filename", "")) <= 255:
        raise HTTPException(422, "Проверьте имя файла")

    now = datetime.now(UTC)
    token = jwt.encode(
        {
            "iss": settings.issuer,
            "aud": "sites",
            "sub": user.id,
            "org_id": "wcb",
            "modules": ["products"],
            "type": "catalog-editor",
            "role": "manager" if can_edit else "viewer",
            "iat": now,
            "exp": now + timedelta(minutes=1),
        },
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )
    try:
        async with httpx.AsyncClient(timeout=25, follow_redirects=False) as client:
            upstream = await client.request(
                request.method,
                f"{base}/api/v1/sites/worldcashbox/{path}",
                headers={"Authorization": f"Bearer {token}", "Content-Type": content_type},
                params={"filename": request.query_params["filename"]} if upload else None,
                content=request.stream() if write else None,
            )
    except httpx.RequestError:
        raise HTTPException(502, "Не удалось связаться с каталогом") from None
    if 300 <= upstream.status_code < 400 or upstream.status_code == 401:
        raise HTTPException(502, "Редактор каталога недоступен")
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )


class TaskItemIn(BaseModel):
    productId: UUID | None = None
    equipmentId: UUID | None = None
    clientId: UUID | None = None
    taskId: str | None = Field(default=None, pattern=TASK_ID)


class ProductLookup(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    code: str
    variant: str | None
    image_url: str | None


class ProductLookupPage(BaseModel):
    items: list[ProductLookup]
    has_more: bool


@router.get("", response_model=ProductLookupPage)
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
        "items": rows[:limit],
        "has_more": len(rows) > limit,
    }


@router.get("/{product_id}", response_model=ProductLookup)
async def get_product(
    product_id: UUID,
    user: User = Depends(require_modules("products", "clients", "board")),
    db: AsyncSession = Depends(get_db),
):
    return await require_active_product(db, require_org_slug(user), str(product_id))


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
