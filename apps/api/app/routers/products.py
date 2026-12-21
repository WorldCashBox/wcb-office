import re
from decimal import Decimal
from typing import Annotated

from datetime import UTC, datetime, timedelta
from uuid import UUID

import httpx

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from jose import jwt
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import assert_wcb_org, require_modules, require_org_slug
from app.security import ALGORITHM, access_cookie_name
from app.models import Client, ClientEquipment, PlatformSite, Product, ProductPlacement, User
from app.services.platform_sites import SITE_KEY_RE
from app.services.product_placements import DraftRequest, Transfer, TransferBatch, detach_archived, migration_preview, prepare_draft, sites_api
from app.routers.clients import TASK_ID, CardLookup, TasksUnavailable, card_lookup
from app.services.clients import access as client_access
from app.services.products import require_active_product, save_local_product
from app.services.product_exchange import ExchangeBatch, Mode, Price, RetailPreview, SbisId, Stock, exchange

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
    local_revision: int | None


class ProductDetails(ProductLookup):
    price: Decimal | None
    stock: Decimal | None
    specifications: dict[str, str]
    sbis_id: str | None
    exchange_mode: str


class ProductFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=300)
    code: str = Field(min_length=1, max_length=255)
    variant: str | None = Field(default=None, min_length=1, max_length=120)
    price: Price | None = None
    stock: Stock | None = None
    specifications: dict[Annotated[str, Field(min_length=1, max_length=120)],
                         Annotated[str, Field(min_length=1, max_length=1000)]] = Field(default_factory=dict, max_length=64)
    sbis_id: SbisId | None = None
    exchange_mode: Mode = "off"

    @model_validator(mode="after")
    def check_binding(self):
        if self.exchange_mode != "off" and not self.sbis_id:
            raise ValueError("Для обмена нужен ID СБИС")
        return self


class ProductVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(strict=True, ge=1)


class ProductEdit(ProductFields, ProductVersion):
    pass


def product_editor(user: User = Depends(require_modules("products"))) -> str:
    if user.role not in CATALOG_EDIT_ROLES:
        raise HTTPException(403, "Недостаточно прав для изменения каталога")
    return require_org_slug(user)


async def placement_client(site_key: str, request: Request,
                           org: str = Depends(product_editor),
                           user: User = Depends(require_modules("sites")),
                           db: AsyncSession = Depends(get_db)):
    if not SITE_KEY_RE.fullmatch(site_key) or not await db.scalar(select(PlatformSite.id).where(
        PlatformSite.org_id == org, PlatformSite.site_key == site_key, PlatformSite.active.is_(True)
    )):
        raise HTTPException(404, "Сайт недоступен.")
    base = settings.catalog_directory_url.rstrip("/")
    if not base:
        raise HTTPException(503, "Подключение Sites не настроено.")
    auth = request.headers.get("authorization", "")
    token = auth[7:] if auth.lower().startswith("bearer ") else request.cookies.get(access_cookie_name())
    if not token:
        raise HTTPException(401, "Нет сессии Office.")
    async with httpx.AsyncClient(base_url=base + "/api/v1/", timeout=25, follow_redirects=False,
                                 headers={"Authorization": "Bearer " + token}) as client:
        me = await sites_api(client, "auth/me")
        if not isinstance(me, dict) or me.get("org_id") != org or me.get("sub") != user.id:
            raise HTTPException(403, "Контекст Sites отличается от Office.")
        yield client


@router.get("/sites/{site_key}/bindings")
async def site_bindings(site_key: str, user: User = Depends(require_modules("sites")),
                        db: AsyncSession = Depends(get_db)):
    """Sites can identify owned fields even without permission to edit the directory."""
    org = require_org_slug(user)
    if not await db.scalar(select(PlatformSite.id).where(
        PlatformSite.org_id == org, PlatformSite.site_key == site_key, PlatformSite.active.is_(True)
    )):
        raise HTTPException(404, "Сайт недоступен.")
    rows = (await db.execute(
        select(ProductPlacement.entry_id, ProductPlacement.product_id,
               ProductPlacement.office_revision, Product.source_revision)
        .join(Product, (Product.org_id == ProductPlacement.org_id) & (Product.id == ProductPlacement.product_id))
        .where(ProductPlacement.org_id == org, ProductPlacement.site_key == site_key)
    )).all()
    return {"org_id": org, "can_edit": "products" in (user.modules or []) and user.role in CATALOG_EDIT_ROLES,
            "items": {entry: {"product_id": pid, "pending": sent != latest}
                      for entry, pid, sent, latest in rows}}


@router.get("/sites/{site_key}/migration-preview")
async def preview_migration(site_key: str, client=Depends(placement_client),
                            org: str = Depends(product_editor), db: AsyncSession = Depends(get_db)):
    return await migration_preview(db, client, org, site_key)


@router.post("/sites/{site_key}/transfer")
async def transfer_product(site_key: str, body: Transfer, client=Depends(placement_client),
                           user: User = Depends(require_modules("sites")), db: AsyncSession = Depends(get_db)):
    if user.role != "admin":
        raise HTTPException(403, "Требуются права администратора.")
    return await migration_preview(db, client, require_org_slug(user), site_key, transfer=body, actor=user.id)


@router.post("/sites/{site_key}/migration/{action}")
async def batch_migration(site_key: str, action: str, body: TransferBatch,
                          client=Depends(placement_client), user: User = Depends(require_modules("sites")),
                          db: AsyncSession = Depends(get_db)):
    if user.role != "admin":
        raise HTTPException(403, "Требуются права администратора.")
    if action not in ("prepare", "transfer"):
        raise HTTPException(404, "Операция недоступна.")
    return await migration_preview(db, client, require_org_slug(user), site_key, transfer=body,
                                   actor=user.id, prepare=action == "prepare")


@router.post("/{product_id}/sites/{site_key}/draft")
async def product_draft(product_id: UUID, site_key: str, body: DraftRequest,
                        client=Depends(placement_client), user: User = Depends(require_modules("sites")),
                        db: AsyncSession = Depends(get_db)):
    return await prepare_draft(db, client, require_org_slug(user), site_key, str(product_id), user.id, body)


@router.get("/{product_id}/placements")
async def product_placements(product_id: UUID, org: str = Depends(product_editor),
                             user: User = Depends(require_modules("sites")), db: AsyncSession = Depends(get_db)):
    await require_active_product(db, org, str(product_id))
    rows = await db.scalars(select(ProductPlacement).where(
        ProductPlacement.org_id == org, ProductPlacement.product_id == str(product_id)
    ).order_by(ProductPlacement.site_key))
    return [dict(site_key=p.site_key, entry_id=p.entry_id, card_key=p.card_key,
                 site_revision=p.site_revision, office_revision=p.office_revision) for p in rows]


@router.delete("/{product_id}/sites/{site_key}/placements/{entry_id}")
async def remove_placement(product_id: UUID, site_key: str, entry_id: UUID,
                           client=Depends(placement_client), user: User = Depends(require_modules("sites")),
                           db: AsyncSession = Depends(get_db)):
    return await detach_archived(db, client, require_org_slug(user), site_key, str(product_id), user.id, entry_id)


@router.post("/exchange/sbis/retail-preview")
async def retail_preview(body: RetailPreview, org: str = Depends(product_editor),
                         db: AsyncSession = Depends(get_db)):
    return await exchange(db, org, body.as_batch())


@router.post("/exchange/sbis")
async def sbis_batch(body: ExchangeBatch, org: str = Depends(product_editor),
                     db: AsyncSession = Depends(get_db)):
    return await exchange(db, org, body)


@router.post("", response_model=ProductDetails, status_code=201)
async def create_product(body: ProductFields, org: str = Depends(product_editor),
                         db: AsyncSession = Depends(get_db)):
    return await save_local_product(db, org, body.model_dump())


@router.put("/{product_id}", response_model=ProductDetails)
async def edit_product(product_id: UUID, body: ProductEdit, org: str = Depends(product_editor),
                       db: AsyncSession = Depends(get_db)):
    changes = body.model_dump(exclude={"expected_revision"}, exclude_unset=True)
    changes["variant"] = body.variant
    if "sbis_id" in changes and "exchange_mode" not in changes:
        changes["exchange_mode"] = "off"
    return await save_local_product(db, org, changes,
                                    product_id=str(product_id), expected=body.expected_revision)


@router.post("/{product_id}/archive", response_model=ProductLookup)
async def archive_product(product_id: UUID, body: ProductVersion, org: str = Depends(product_editor),
                          db: AsyncSession = Depends(get_db)):
    return await save_local_product(db, org, {"archived_at": datetime.now(UTC)},
                                    product_id=str(product_id), expected=body.expected_revision)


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


class DirectoryPage(BaseModel):
    items: list[ProductDetails]
    has_more: bool


@router.get("/directory", response_model=DirectoryPage)
async def directory(q: str = Query(default="", max_length=200),
                    limit: int = Query(default=50, ge=1, le=100),
                    offset: int = Query(default=0, ge=0),
                    user: User = Depends(require_modules("products")),
                    db: AsyncSession = Depends(get_db)):
    return await list_products(q, limit, offset, user, db)


@router.get("/directory/{product_id}", response_model=ProductDetails)
async def directory_card(product_id: UUID, user: User = Depends(require_modules("products")),
                         db: AsyncSession = Depends(get_db)):
    return await require_active_product(db, require_org_slug(user), str(product_id))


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
