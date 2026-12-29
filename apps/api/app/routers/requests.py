"""Office owns request content, status and links across intake channels."""

from typing import Literal
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

import secrets
from fastapi import APIRouter, Header, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError

from app.config import settings
from app.database import get_db
from app.dependencies import require_modules, require_org_slug
from app.models import AuditEvent, Client, Inquiry, PlatformSite, Product
from app.routers.workspaces import current_workspace
from app.services.clients import access
from app.services.mcp_crud import Department, TaskRecord, TaskTitle
from app.services.mcp_tools import call_tasks
from app.services.platform_sites import SITE_KEY_RE
from app.services.request_display import display_payload
from app.services.products import require_active_product

router = APIRouter(prefix="/requests", tags=["requests"])
Status = Literal["new", "working", "done", "spam"]


async def actor(
    request: Request, response: Response, user=Depends(require_modules("requests")), db=Depends(get_db)
):
    response.headers["Cache-Control"] = "private, no-store"
    require_org_slug(user)
    policy = await current_workspace(db, user)
    if policy.roles:
        action = "read" if request.method == "GET" else "write"
        if not policy.allows("requests", action):
            raise HTTPException(403, "Нет доступа к обращениям")
    elif user.role not in {"manager", "integrator", "admin"}:
        raise HTTPException(403, "Нет доступа к обращениям")
    return user


class Manual(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=200)
    phone: str = Field(min_length=1, max_length=100)
    comment: str = Field(min_length=1, max_length=5000)


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1)
    previous: Status


class Change(Version):
    status: Status | None = None
    client_id: UUID | None = None
    product_id: UUID | None = None


class Transfer(Version):
    title: TaskTitle
    department: Department


class Lead(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, str_max_length=500)
    external_id: UUID
    name: str = Field(min_length=1)
    phone: str = Field(min_length=1, max_length=50)
    city: str
    formType: Literal["consultation", "request", "callback", "product", "equipment"]
    consent: Literal[True]
    email: str | None = None
    comment: str | None = Field(None, max_length=5000)
    productName: str | None = None
    productSlug: str | None = None
    sourcePage: str | None = Field(None, max_length=2048)
    serviceTopic: str | None = None
    conversationId: str | None = None
    pageSeconds: int | None = Field(None, strict=True, ge=0, le=604800)
    emailOk: bool | None = None
    crmOk: bool | None = None


class DigitalLead(Lead):
    """Digital sends no consent flag and accepts email-only builder requests."""

    consent: None
    phone: str = Field(max_length=50)


async def machine(
    site_key: str, authorization: str = Header(""), x_request_org: str = Header(""), db=Depends(get_db)
):
    matches = [
        (org, key)
        for org, sites in settings.request_ingest_tokens.items()
        for key, token in sites.items()
        if len(token.strip()) >= 32
        and secrets.compare_digest(authorization.encode(), ("Bearer " + token).encode())
    ]
    if len(matches) != 1 or matches[0][1] != site_key or not SITE_KEY_RE.fullmatch(site_key):
        raise HTTPException(401, "Invalid source")
    org = matches[0][0]
    if not org or org != x_request_org:
        raise HTTPException(403, "Invalid organization")
    if not await db.scalar(
        select(PlatformSite.id).where(
            PlatformSite.org_id == org, PlatformSite.site_key == site_key, PlatformSite.active.is_(True)
        )
    ):
        raise HTTPException(404, "Site unavailable")
    return org


@router.post("/ingest/{site_key}")
async def ingest(site_key: str, body: Lead | DigitalLead, org=Depends(machine), db=Depends(get_db)):
    if isinstance(body, DigitalLead) and (
        (org, site_key) != ("wcb", "digital") or not (body.phone or body.email)
    ):
        raise HTTPException(422, "Invalid source or contact")
    payload = body.model_dump(exclude={"external_id"})
    if body.pageSeconds is None:
        payload.pop("pageSeconds")
    source = "site-" + site_key
    external = str(body.external_id)
    row = Inquiry(
        org_id=org, source=source, id=str(uuid4()), external_id=external, payload=payload, status="new"
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        prior = await db.scalar(
            select(Inquiry).where(
                Inquiry.org_id == org, Inquiry.source == source, Inquiry.external_id == external
            )
        )
        if not prior or prior.payload != payload:
            raise HTTPException(409, "Conflicting delivery") from None
        return {"created": False, "id": prior.id}
    return {"created": True, "id": row.id}


@router.get("")
async def sources(user=Depends(actor), db=Depends(get_db)):
    sources = [{"id": "manual", "name": "Вручную"}]
    sites = await db.scalars(
        select(PlatformSite).where(PlatformSite.org_id == user.org_id).order_by(PlatformSite.name)
    )
    sources.extend(
        {"id": "site-" + s.site_key, "name": s.name, "origin": (s.origins or {}).get("production")}
        for s in sites
    )
    return {"sources": sources, "modules": sorted(set(user.modules) & ({"board", "clients", "products"} | ({"sites"} if user.role == "admin" else set())))}


@router.post("", status_code=201)
async def register(body: Manual, user=Depends(actor), db=Depends(get_db)):
    key = str(uuid4())
    db.add(Inquiry(org_id=user.org_id, id=key, source="manual", status="new", payload=body.model_dump()))
    await db.commit()
    return {"id": key}


@router.get("/unread-count")
async def unread_count(user=Depends(actor), db=Depends(get_db)):
    """Новые заявки для красного числа в меню офиса, как непрочитанные сообщения."""
    total = await db.scalar(
        select(func.count()).select_from(Inquiry).where(Inquiry.org_id == user.org_id, Inquiry.status == "new")
    )
    return {"count": int(total or 0)}


@router.get("/site-{site_key}/conversation-names")
async def names(site_key: str, ids: list[UUID] = Query(...), user=Depends(actor), db=Depends(get_db)):
    if len(ids) > 20 or "sites" not in user.modules:
        raise HTTPException(403, "Unavailable")
    conversation = Inquiry.payload["conversationId"].as_string()
    records = await db.execute(
        select(conversation, Inquiry.payload["name"].as_string())
        .where(
            Inquiry.org_id == user.org_id,
            Inquiry.source == "site-" + site_key,
            conversation.in_([str(i) for i in ids]),
        )
        .order_by(Inquiry.created_at, Inquiry.id)
    )
    return dict(records.all())


@router.get("/{source}")
async def page(
    source: str,
    offset: int = Query(0, ge=0),
    status: Status | None = None,
    inquiry: UUID | None = None,
    user=Depends(actor),
    db=Depends(get_db),
):
    scope = select(Inquiry).where(Inquiry.org_id == user.org_id)
    if inquiry:
        scope = scope.where(Inquiry.id == str(inquiry))
    if source == "sites":
        scope = scope.where(Inquiry.source.startswith("site-"))
    elif source != "all":
        scope = scope.where(Inquiry.source == source)
    if status:
        scope = scope.where(Inquiry.status == status)
    records = (
        await db.scalars(
            scope.order_by(Inquiry.created_at.desc(), Inquiry.source.desc(), Inquiry.id.desc())
            .offset(offset)
            .limit(51)
        )
    ).all()
    rows = records[:50]
    data = {"more": len(records) > 50, "items": []}
    clients, products = {}, {}
    if "clients" in user.modules and any(r.client_id for r in rows):
        try:
            acl = await access.load_access(db, user)
            clients = dict(
                (
                    await db.execute(
                        select(Client.id, Client.name).where(
                            acl.clause(), Client.id.in_([r.client_id for r in rows])
                        )
                    )
                ).all()
            )
        except HTTPException as exc:
            if exc.status_code != 403:
                raise
    if "products" in user.modules:
        products = dict(
            (
                await db.execute(
                    select(Product.id, Product.name).where(
                        Product.org_id == user.org_id, Product.id.in_([r.product_id for r in rows])
                    )
                )
            ).all()
        )

    for row in rows:
        item = dict(
            id=row.id,
            source=row.source,
            created_at=row.created_at,
            status=row.status,
            payload=display_payload(row.source, row.payload),
            revision=row.revision,
        )
        data["items"].append(item)
        if row.client_id in clients:
            item["client"] = {"id": row.client_id, "name": clients[row.client_id]}
        if row.product_id in products:
            item["product"] = {"id": row.product_id, "name": products[row.product_id]}
        if row.task_id and "board" in user.modules:
            item["task"] = {"id": row.task_id, "department": row.department}

    return data


async def current(db, user, source, key, body):
    row = await db.get(Inquiry, (user.org_id, source, str(key)), with_for_update=True)
    if not row:
        raise HTTPException(404, "Заявка не найдена")
    if row.status != body.previous or row.revision != body.revision:
        raise HTTPException(409, "Заявка изменилась. Обновите список.")
    return row


def audit(db, user, row, action):
    db.add(
        AuditEvent(
            org_id=user.org_id,
            actor_id=user.id,
            action="request." + action,
            entity_type="request",
            entity_id=row.id,
            meta={"source": row.source, "status": row.status},
        )
    )


async def save(db, row):
    db.add(row)
    try:
        await db.commit()
    except (IntegrityError, StaleDataError):
        await db.rollback()
        raise HTTPException(409, "Заявка изменилась. Обновите список.") from None


@router.patch("/{source}/{key}")
async def edit(source: str, key: UUID, body: Change, user=Depends(actor), db=Depends(get_db)):
    row = await current(db, user, source, key, body)
    fields = body.model_fields_set & {"status", "client_id", "product_id"}
    if len(fields) != 1:
        raise HTTPException(422, "Выберите одно изменение")
    if "client_id" in fields and "clients" in user.modules:
        acl = await access.load_access(db, user)
        if row.client_id:
            await access.get_client(db, acl, row.client_id)
        row.client_id = (await access.get_client(db, acl, str(body.client_id))).id if body.client_id else None
    elif "product_id" in fields and "products" in user.modules:
        row.product_id = (
            (await require_active_product(db, user.org_id, str(body.product_id))).id
            if body.product_id
            else None
        )
    elif body.status:
        row.status = body.status
    else:
        raise HTTPException(403, "Нет доступа к изменению")
    audit(db, user, row, next(iter(fields)))
    await save(db, row)
    return {"ok": True}


@router.post("/{source}/{key}/task", dependencies=[Depends(require_modules("board"))])
async def handoff(source: str, key: UUID, body: Transfer, user=Depends(actor), db=Depends(get_db)):
    row = await current(db, user, source, key, body)
    payload = display_payload(row.source, row.payload)
    if row.task_id or body.previous in {"spam", "done"}:
        raise HTTPException(409, "Заявка уже передана или закрыта")
    # Same task identity even after a timeout or a retry by another manager.
    task_id = str(uuid5(NAMESPACE_URL, f"office/requests/{user.org_id}/{source}/{key}"))
    fields = {"task_id": task_id, "title": body.title, "department": body.department}
    lines = [f"Заявка {source} — {key}"]
    lines.extend(
        payload.get(k) for k in ("name", "phone", "email", "city", "comment", "serviceTopic", "productName")
    )
    if row.client_id:
        if "clients" not in user.modules:
            raise HTTPException(403, "Для передачи заявки нужен доступ к клиенту")
        await access.get_client(db, await access.load_access(db, user), row.client_id)
        fields["client_id"] = row.client_id
    if row.product_id and "products" in user.modules:
        lines.append((await require_active_product(db, user.org_id, row.product_id)).name)
    fields["description"] = "\n".join(filter(None, lines))
    task = await call_tasks(db, user, "create", fields, TaskRecord)
    if task.id != task_id:
        raise HTTPException(502, "Tasks вернул другой номер задачи")
    row.task_id, row.department = task.id, task.department
    row.status = "done"
    audit(db, user, row, "task")
    await save(db, row)
    return {"ok": True}
