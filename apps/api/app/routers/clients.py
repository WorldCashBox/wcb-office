"""Clients module (CRM for managers). All access goes through services.clients.access."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from typing import Any, Literal

from typing import Awaitable, Callable

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user, require_modules
from app.models import (
    Client,
    ClientAccessGrant,
    ClientBranch,
    ClientContact,
    ClientContactChannel,
    ClientDeal,
    ClientEquipment,
    ClientFieldDef,
    ClientInteraction,
    ClientSavedView,
    OrgSetting,
    Product,
    User,
)
from app.routers.workspaces import member_ids, tasks_workspace_token
from app.security import access_cookie_name
from app.services import audit
from app.services.clients import access as acl
from app.services.clients.fields import FIELD_TYPES, FieldError, validate_custom_values
from app.services.products import require_active_product

router = APIRouter(tags=["clients"])
main = APIRouter(prefix="/clients", dependencies=[Depends(require_modules("clients"))])

STATUSES = ("lead", "active", "paused", "lost")
SOURCES = ("manual", "sbis", "bitrix")
CHANNEL_KINDS = ("phone", "email", "whatsapp", "telegram", "max", "other")
DEAL_KINDS = ("new_product", "renewal")
DEAL_STATUSES = ("open", "won", "lost")
EQUIPMENT_STATUSES = ("in_use", "repair", "decommissioned")
MANUAL_INTERACTIONS = ("note", "call", "message", "email", "meeting")
SORTS = {"name": Client.name, "created_at": Client.created_at, "updated_at": Client.updated_at,
         "status": Client.status, "inn": Client.inn}

Status = Literal["lead", "active", "paused", "lost"]


def _now() -> datetime:
    return datetime.now(UTC)


def _unprocessable(message: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, message)


async def _access(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)) -> acl.ClientAccess:
    return await acl.load_access(db, user)


def _check_inn(inn: str, kind: str) -> str:
    inn = (inn or "").strip()
    if not inn:
        return ""
    want = 10 if kind == "legal" else 12
    if not inn.isdigit() or len(inn) != want:
        raise ValueError(f"ИНН: {want} цифр для {'юрлица' if kind == 'legal' else 'ИП'}")
    return inn


# ------------------------------------------------------------------ schemas


class ClientIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    kind: Literal["legal", "ip"] = "legal"
    inn: str = ""
    status: Status = "active"
    owner_id: str | None = None
    parent_client_id: str | None = None
    source: Literal["manual", "sbis", "bitrix"] = "manual"
    external_id: str | None = Field(default=None, max_length=255)
    custom: dict[str, Any] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Название обязательно")
        return v

    @model_validator(mode="after")
    def _inn(self):
        self.inn = _check_inn(self.inn, self.kind)
        return self


class ClientPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    kind: Literal["legal", "ip"] | None = None
    inn: str | None = None
    status: Status | None = None
    owner_id: str | None = None
    parent_client_id: str | None = None
    custom: dict[str, Any] | None = None


class ChannelIn(BaseModel):
    kind: Literal["phone", "email", "whatsapp", "telegram", "max", "other"]
    value: str = Field(min_length=1, max_length=255)
    external_id: str | None = Field(default=None, max_length=255)


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    position: str = Field(default="", max_length=255)
    is_primary: bool = False
    channels: list[ChannelIn] = Field(default_factory=list, max_length=20)


class ContactPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    position: str | None = Field(default=None, max_length=255)
    is_primary: bool | None = None
    channels: list[ChannelIn] | None = Field(default=None, max_length=20)


class DealIn(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    product: str = Field(default="", max_length=255)
    kind: Literal["new_product", "renewal"] = "new_product"
    amount: float = Field(default=0, ge=0)
    status: Literal["open", "won", "lost"] = "open"
    owner_id: str | None = None


class DealPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=255)
    product: str | None = Field(default=None, max_length=255)
    kind: Literal["new_product", "renewal"] | None = None
    amount: float | None = Field(default=None, ge=0)
    status: Literal["open", "won", "lost"] | None = None


class InteractionIn(BaseModel):
    kind: Literal["note", "call", "message", "email", "meeting"] = "note"
    source: str = Field(default="manual", min_length=1, max_length=30)
    external_id: str | None = Field(default=None, max_length=255)
    occurred_at: datetime | None = None
    contact_id: str | None = None
    channel_id: str | None = None
    body: str = Field(default="", max_length=10000)
    payload: dict[str, Any] = Field(default_factory=dict)


class BranchIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    address: str = Field(default="", max_length=500)
    phone: str = Field(default="", max_length=64)

    @field_validator("name")
    @classmethod
    def _branch_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Название филиала обязательно")
        return v


class BranchPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    address: str | None = Field(default=None, max_length=500)
    phone: str | None = Field(default=None, max_length=64)
    position: int | None = None


class EquipmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    product_id: str | None = Field(default=None, max_length=36)
    branch_id: str | None = None
    model: str = Field(default="", max_length=255)
    serial_number: str = Field(default="", max_length=100)
    status: Literal["in_use", "repair", "decommissioned"] = "in_use"
    note: str = Field(default="", max_length=5000)


class EquipmentPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    product_id: str | None = Field(default=None, max_length=36)
    branch_id: str | None = None
    model: str | None = Field(default=None, max_length=255)
    serial_number: str | None = Field(default=None, max_length=100)
    status: Literal["in_use", "repair", "decommissioned"] | None = None
    note: str | None = Field(default=None, max_length=5000)


class FieldIn(BaseModel):
    key: str = Field(pattern=r"^[a-z][a-z0-9_]{0,49}$")
    label: str = Field(min_length=1, max_length=100)
    type: Literal["text", "number", "date", "bool", "select"] = "text"
    section: str = Field(default="", max_length=100)
    options: list[str] = Field(default_factory=list, max_length=100)
    engineer_visible: bool = False
    position: int = 0

    @model_validator(mode="after")
    def _select(self):
        if self.type == "select" and not self.options:
            raise ValueError("Для списка нужны варианты")
        if self.type != "select":
            self.options = []
        return self


class FieldPatch(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=100)
    section: str | None = Field(default=None, max_length=100)
    options: list[str] | None = Field(default=None, max_length=100)
    engineer_visible: bool | None = None
    position: int | None = None


class SettingsIn(BaseModel):
    visibility_mode: Literal["all", "own_and_granted"]


class GrantIn(BaseModel):
    user_id: str
    level: Literal["read", "write"] = "read"


class ViewIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    filters: dict[str, Any] = Field(default_factory=dict)


# ------------------------------------------------------------------ helpers


async def _active_defs(db: AsyncSession, org_id: str) -> dict[str, ClientFieldDef]:
    rows = (
        await db.execute(
            select(ClientFieldDef)
            .where(ClientFieldDef.org_id == org_id, ClientFieldDef.archived_at.is_(None))
            .order_by(ClientFieldDef.position, ClientFieldDef.label)
        )
    ).scalars().all()
    return {d.key: d for d in rows}


def _visible_custom(custom: dict | None, defs: dict[str, ClientFieldDef]) -> dict:
    return {k: v for k, v in (custom or {}).items() if k in defs}


async def _names(db: AsyncSession, ids: set[str | None]) -> dict[str, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    rows = (await db.execute(select(User.id, User.name).where(User.id.in_(ids)))).all()
    return {uid: name for uid, name in rows}


async def _member_or_422(db: AsyncSession, access: acl.ClientAccess, user_id: str) -> None:
    if user_id not in await member_ids(db, access.org_id):
        raise _unprocessable("Пользователь не из этой организации")


async def _check_parent(db: AsyncSession, access: acl.ClientAccess, parent_id: str, self_id: str | None) -> None:
    seen = set()
    current: str | None = parent_id
    while current:
        if current == self_id or current in seen or len(seen) > 20:
            raise _unprocessable("Недопустимый родительский клиент")
        seen.add(current)
        row = (
            await db.execute(select(Client.parent_client_id).where(Client.id == current, access.clause()))
        ).first()
        if row is None:
            raise _unprocessable("Родительский клиент не найден")
        current = row[0]


async def _log(db: AsyncSession, client: Client, user: User, body: str, payload: dict | None = None) -> None:
    db.add(ClientInteraction(
        org_id=client.org_id, client_id=client.id, kind="system", source="system",
        occurred_at=_now(), author_id=user.id, body=body, payload=payload or {},
    ))


async def _commit(db: AsyncSession, detail: str = "Конфликт данных") -> None:
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail) from None


def _client_out(c: Client, defs: dict, names: dict[str, str]) -> dict:
    return {
        "id": c.id, "name": c.name, "kind": c.kind, "inn": c.inn, "status": c.status,
        "owner_id": c.owner_id, "owner_name": names.get(c.owner_id or "", ""),
        "parent_client_id": c.parent_client_id, "source": c.source, "external_id": c.external_id,
        "custom": _visible_custom(c.custom, defs),
        "created_at": c.created_at, "updated_at": c.updated_at,
    }


async def _contacts_out(db: AsyncSession, client_ids: list[str]) -> dict[str, list[dict]]:
    out: dict[str, list[dict]] = {cid: [] for cid in client_ids}
    if not client_ids:
        return out
    contacts = (
        await db.execute(
            select(ClientContact)
            .where(ClientContact.client_id.in_(client_ids), ClientContact.deleted_at.is_(None))
            .order_by(ClientContact.is_primary.desc(), ClientContact.created_at)
        )
    ).scalars().all()
    channels = (
        await db.execute(
            select(ClientContactChannel).where(ClientContactChannel.contact_id.in_([c.id for c in contacts]))
        )
    ).scalars().all() if contacts else []
    by_contact: dict[str, list[dict]] = {}
    for ch in channels:
        by_contact.setdefault(ch.contact_id, []).append(
            {"id": ch.id, "kind": ch.kind, "value": ch.value, "external_id": ch.external_id}
        )
    for c in contacts:
        out[c.client_id].append({
            "id": c.id, "name": c.name, "position": c.position, "is_primary": c.is_primary,
            "channels": by_contact.get(c.id, []),
        })
    return out


def _contact_out(c: ClientContact, channels: list[ClientContactChannel]) -> dict:
    return {
        "id": c.id, "name": c.name, "position": c.position, "is_primary": c.is_primary,
        "channels": [{"id": ch.id, "kind": ch.kind, "value": ch.value, "external_id": ch.external_id} for ch in channels],
    }


_STRIP = ((" ", ""), ("(", ""), (")", ""), ("-", ""), ("+", ""))


def _digits_sql(col):
    expr = col
    for a, b in _STRIP:
        expr = func.replace(expr, a, b)
    return expr


# ------------------------------------------------------------------ settings, fields, views (static paths first)


@main.get("/settings")
async def get_settings(access: acl.ClientAccess = Depends(_access)):
    return {"visibility_mode": access.mode, "level": access.level, "can_manage": access.can_manage}


@main.put("/settings")
async def put_settings(payload: SettingsIn, user: User = Depends(get_current_user),
                       access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    if not access.can_manage:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    row = (await db.execute(select(OrgSetting).where(
        OrgSetting.org_id == access.org_id, OrgSetting.key == acl.SETTINGS_KEY))).scalar_one_or_none()
    value = {"visibility_mode": payload.visibility_mode}
    if row is None:
        db.add(OrgSetting(org_id=access.org_id, key=acl.SETTINGS_KEY, value=value, updated_by=user.id))
    else:
        row.value = {**(row.value or {}), **value}
        row.updated_by = user.id
    await audit.record(db, action="clients.settings", actor=user, org_id=access.org_id,
                       entity_type="clients", meta=value)
    await db.commit()
    return {"visibility_mode": payload.visibility_mode, "level": access.level, "can_manage": True}


def _field_out(d: ClientFieldDef) -> dict:
    return {"id": d.id, "key": d.key, "label": d.label, "type": d.type, "section": d.section,
            "options": d.options or [], "engineer_visible": d.engineer_visible, "position": d.position}


@main.get("/fields")
async def list_fields(access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    return [_field_out(d) for d in (await _active_defs(db, access.org_id)).values()]


@main.post("/fields", status_code=201)
async def create_field(payload: FieldIn, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    if not access.can_manage:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    d = ClientFieldDef(org_id=access.org_id, **payload.model_dump())
    db.add(d)
    await _commit(db, "Поле с таким ключом уже есть")
    return _field_out(d)


async def _field_or_404(db: AsyncSession, access: acl.ClientAccess, field_id: str) -> ClientFieldDef:
    d = (await db.execute(select(ClientFieldDef).where(
        ClientFieldDef.id == field_id, ClientFieldDef.org_id == access.org_id,
        ClientFieldDef.archived_at.is_(None)))).scalar_one_or_none()
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Поле не найдено")
    return d


@main.patch("/fields/{field_id}")
async def patch_field(field_id: str, payload: FieldPatch, access: acl.ClientAccess = Depends(_access),
                      db: AsyncSession = Depends(get_db)):
    if not access.can_manage:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    d = await _field_or_404(db, access, field_id)
    data = payload.model_dump(exclude_unset=True)
    if "options" in data and d.type != "select":
        data.pop("options")
    for k, v in data.items():
        setattr(d, k, v)
    await db.commit()
    return _field_out(d)


@main.delete("/fields/{field_id}", status_code=204)
async def archive_field(field_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    if not access.can_manage:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    d = await _field_or_404(db, access, field_id)
    d.archived_at = _now()
    await db.commit()
    return Response(status_code=204)


@main.get("/views")
async def list_views(user: User = Depends(get_current_user), access: acl.ClientAccess = Depends(_access),
                     db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(ClientSavedView).where(
        ClientSavedView.org_id == access.org_id, ClientSavedView.user_id == user.id
    ).order_by(ClientSavedView.created_at))).scalars().all()
    return [{"id": v.id, "name": v.name, "filters": v.filters} for v in rows]


@main.post("/views", status_code=201)
async def create_view(payload: ViewIn, user: User = Depends(get_current_user),
                      access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    count = (await db.execute(select(func.count()).select_from(ClientSavedView).where(
        ClientSavedView.org_id == access.org_id, ClientSavedView.user_id == user.id))).scalar_one()
    if count >= 50:
        raise _unprocessable("Слишком много сохранённых видов")
    v = ClientSavedView(org_id=access.org_id, user_id=user.id, name=payload.name.strip(), filters=payload.filters)
    db.add(v)
    await db.commit()
    return {"id": v.id, "name": v.name, "filters": v.filters}


@main.delete("/views/{view_id}", status_code=204)
async def delete_view(view_id: str, user: User = Depends(get_current_user),
                      access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    v = (await db.execute(select(ClientSavedView).where(
        ClientSavedView.id == view_id, ClientSavedView.org_id == access.org_id,
        ClientSavedView.user_id == user.id))).scalar_one_or_none()
    if v is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Вид не найден")
    await db.delete(v)
    await db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ clients


@main.get("")
async def list_clients(
    request: Request,
    q: str = "", status_: str | None = None, owner_id: str | None = None, source: str | None = None,
    sort: str = "name", limit: int = 50, offset: int = 0,
    access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db),
):
    qp = request.query_params
    status_filter = qp.get("status") or status_
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    defs = await _active_defs(db, access.org_id)
    conds = [access.clause()]
    q = q.strip()
    if q:
        like = f"%{q.lower()}%"
        parts = [func.lower(Client.name).like(like), Client.inn.like(f"{q}%")]
        by_contact = select(ClientContact.client_id).where(
            ClientContact.deleted_at.is_(None), func.lower(ClientContact.name).like(like))
        parts.append(Client.id.in_(by_contact))
        digits = re.sub(r"\D", "", q)
        if len(digits) >= 4:
            by_phone = select(ClientContact.client_id).join(
                ClientContactChannel, ClientContactChannel.contact_id == ClientContact.id
            ).where(ClientContact.deleted_at.is_(None),
                    _digits_sql(ClientContactChannel.value).like(f"%{digits}%"))
            parts.append(Client.id.in_(by_phone))
        conds.append(or_(*parts))
    if status_filter:
        if status_filter not in STATUSES:
            raise _unprocessable("Неизвестный статус")
        conds.append(Client.status == status_filter)
    if owner_id:
        conds.append(Client.owner_id == owner_id)
    if source:
        if source not in SOURCES:
            raise _unprocessable("Неизвестный источник")
        conds.append(Client.source == source)
    for name, value in qp.multi_items():
        if name.startswith("cf."):
            key = name[3:]
            if key not in defs:
                raise _unprocessable(f"Неизвестное поле «{key}»")
            conds.append(Client.custom.op("->>")(key) == value)
    where = and_(*conds)
    total = (await db.execute(select(func.count()).select_from(Client).where(where))).scalar_one()
    desc = sort.startswith("-")
    col = SORTS.get(sort.lstrip("-"))
    if col is None:
        raise _unprocessable("Недопустимая сортировка")
    order = [col.desc() if desc else col.asc(), Client.id]
    rows = (await db.execute(select(Client).where(where).order_by(*order).limit(limit).offset(offset))).scalars().all()
    ids = [c.id for c in rows]
    names = await _names(db, {c.owner_id for c in rows})
    contacts = await _contacts_out(db, ids)
    last = dict((await db.execute(
        select(ClientInteraction.client_id, func.max(ClientInteraction.occurred_at))
        .where(ClientInteraction.client_id.in_(ids), ClientInteraction.kind != "system")
        .group_by(ClientInteraction.client_id))).all()) if ids else {}
    items = []
    for c in rows:
        item = _client_out(c, defs, names)
        primary = (contacts[c.id] or [None])[0]
        phone = next((ch["value"] for ch in (primary or {}).get("channels", []) if ch["kind"] == "phone"), "")
        item["primary_contact"] = {"name": primary["name"], "phone": phone} if primary else None
        item["last_interaction_at"] = last.get(c.id)
        items.append(item)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


@main.post("", status_code=201)
async def create_client(payload: ClientIn, user: User = Depends(get_current_user),
                        access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    return await create_client_record(payload, user, access, db)


async def create_client_record(
    payload: ClientIn,
    user: User,
    access: acl.ClientAccess,
    db: AsyncSession,
    *,
    client_id: str | None = None,
    request_fingerprint: str | None = None,
):
    if access.level == "read":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    defs = await _active_defs(db, access.org_id)
    try:
        custom = {k: v for k, v in validate_custom_values(payload.custom, defs).items() if v is not None}
    except FieldError as e:
        raise _unprocessable(str(e)) from None
    owner_id = payload.owner_id or user.id
    if owner_id != user.id:
        await _member_or_422(db, access, owner_id)
    if payload.parent_client_id:
        await _check_parent(db, access, payload.parent_client_id, None)
    c = Client(
        org_id=access.org_id, name=payload.name, kind=payload.kind, inn=payload.inn, status=payload.status,
        owner_id=owner_id, parent_client_id=payload.parent_client_id, source=payload.source,
        external_id=payload.external_id, custom=custom, created_by=user.id,
    )
    if client_id is not None:
        c.id = client_id
    db.add(c)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Клиент с таким внешним id уже есть") from None
    # The creator keeps explicit access whoever the owner is; only a manager can take it away.
    db.add(ClientAccessGrant(org_id=access.org_id, client_id=c.id, user_id=user.id,
                             level="write", granted_by=user.id))
    await _log(db, c, user, "Клиент создан", {"source": c.source})
    await audit.record(db, action="clients.create", actor=user, org_id=access.org_id,
                       entity_type="client", entity_id=c.id,
                       meta={"mcp_request_fingerprint": request_fingerprint} if request_fingerprint else None)
    await _commit(db, "Клиент с таким внешним id уже есть")
    names = await _names(db, {c.owner_id})
    return _client_out(c, defs, names)


@main.get("/{client_id}")
async def get_client_detail(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    defs = await _active_defs(db, access.org_id)
    names = await _names(db, {c.owner_id})
    out = _client_out(c, defs, names)
    out["contacts"] = (await _contacts_out(db, [c.id]))[c.id]
    deals = (await db.execute(select(ClientDeal).where(
        ClientDeal.client_id == c.id, ClientDeal.deleted_at.is_(None)))).scalars().all()
    equipment = (await db.execute(select(func.count()).select_from(ClientEquipment).where(
        ClientEquipment.client_id == c.id, ClientEquipment.deleted_at.is_(None)))).scalar_one()
    last = (await db.execute(select(func.max(ClientInteraction.occurred_at)).where(
        ClientInteraction.client_id == c.id, ClientInteraction.kind != "system"))).scalar_one()
    out["summary"] = {
        "deals_open": sum(1 for d in deals if d.status == "open"),
        "deals_won_amount": sum(d.amount for d in deals if d.status == "won"),
        "equipment_count": equipment,
        "last_interaction_at": last,
    }
    grant = await acl.grant_of(db, access, c.id)
    out["can_edit"] = access.allows(owner_id=c.owner_id, grant=grant, need="write")
    out["can_share"] = access.can_manage or (c.owner_id == access.user_id and access.level != "read")
    out["can_revoke"] = access.can_manage
    await audit.record(db, action="clients.view", actor_id=access.user_id, org_id=access.org_id,
                       entity_type="client", entity_id=c.id)
    await db.commit()
    return out


@main.get("/{client_id}/link-check")
async def link_check(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    """Used by Tasks before attaching a client to a task: is this client visible to the caller?"""
    c = await acl.get_client(db, access, client_id)
    return {"ok": True, "id": c.id, "name": c.name}


@main.patch("/{client_id}")
async def patch_client(client_id: str, payload: ClientPatch, user: User = Depends(get_current_user),
                       access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    return await update_client_record(client_id, payload, user, access, db)


async def update_client_record(
    client_id: str, payload: ClientPatch, user: User, access: acl.ClientAccess, db: AsyncSession,
):
    c = await acl.get_client(db, access, client_id, "write")
    data = payload.model_dump(exclude_unset=True)
    defs = await _active_defs(db, access.org_id)
    changed: list[str] = []
    labels = {"name": "название", "kind": "тип", "inn": "ИНН", "status": "статус", "owner_id": "ответственный",
              "parent_client_id": "родитель", "custom": "поля"}
    custom_in = data.pop("custom", None)
    kind = data.get("kind", c.kind)
    if "inn" in data or "kind" in data:
        try:
            data["inn"] = _check_inn(data.get("inn", c.inn) or "", kind)
        except ValueError as e:
            raise _unprocessable(str(e)) from None
    if data.get("owner_id") and data["owner_id"] != c.owner_id:
        await _member_or_422(db, access, data["owner_id"])
    if data.get("parent_client_id"):
        await _check_parent(db, access, data["parent_client_id"], c.id)
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
        if not data["name"]:
            raise _unprocessable("Название обязательно")
    for k, v in data.items():
        if v is None and k in ("name", "kind", "status", "inn"):
            continue
        if getattr(c, k) != v:
            setattr(c, k, v)
            changed.append("owner" if k == "owner_id" else k)
    if custom_in is not None:
        try:
            validated = validate_custom_values(custom_in, defs)
        except FieldError as e:
            raise _unprocessable(str(e)) from None
        merged = dict(c.custom or {})
        for k, v in validated.items():
            if v is None:
                merged.pop(k, None)
            else:
                merged[k] = v
        if merged != (c.custom or {}):
            c.custom = merged
            changed.append("custom")
    if changed:
        what = ", ".join(labels.get({"owner": "owner_id"}.get(k, k), k) for k in changed)
        await _log(db, c, user, f"Изменено: {what}", {"changed": changed})
    await _commit(db)
    await db.refresh(c)  # updated_at is set by the database
    return _client_out(c, defs, await _names(db, {c.owner_id}))


@main.delete("/{client_id}", status_code=204)
async def delete_client(client_id: str, user: User = Depends(get_current_user),
                        access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    await delete_client_record(client_id, user, access, db)
    return Response(status_code=204)


async def delete_client_record(client_id: str, user: User, access: acl.ClientAccess, db: AsyncSession):
    c = await acl.get_client(db, access, client_id, "write")
    if not (access.can_manage or c.owner_id == access.user_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    c.deleted_at = _now()
    await audit.record(db, action="clients.delete", actor=user, org_id=access.org_id,
                       entity_type="client", entity_id=c.id)
    await db.commit()


# ------------------------------------------------------------------ contacts


async def _set_channels(db: AsyncSession, contact: ClientContact, channels: list[ChannelIn]) -> list[ClientContactChannel]:
    await db.execute(delete(ClientContactChannel).where(ClientContactChannel.contact_id == contact.id))
    rows = [ClientContactChannel(contact_id=contact.id, kind=ch.kind, value=ch.value.strip(), external_id=ch.external_id)
            for ch in channels]
    db.add_all(rows)
    return rows


async def _unset_primary(db: AsyncSession, client_id: str, keep: str) -> None:
    others = (await db.execute(select(ClientContact).where(
        ClientContact.client_id == client_id, ClientContact.id != keep, ClientContact.is_primary.is_(True)))).scalars().all()
    for o in others:
        o.is_primary = False


@main.get("/{client_id}/contacts")
async def list_contacts(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    return (await _contacts_out(db, [c.id]))[c.id]


@main.post("/{client_id}/contacts", status_code=201)
async def create_contact(client_id: str, payload: ContactIn, access: acl.ClientAccess = Depends(_access),
                         db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    contact = ClientContact(org_id=access.org_id, client_id=c.id, name=payload.name.strip(),
                            position=payload.position, is_primary=payload.is_primary)
    db.add(contact)
    await db.flush()
    channels = await _set_channels(db, contact, payload.channels)
    if payload.is_primary:
        await _unset_primary(db, c.id, contact.id)
    await db.commit()
    return _contact_out(contact, channels)


async def _contact_or_404(db: AsyncSession, client: Client, contact_id: str) -> ClientContact:
    contact = (await db.execute(select(ClientContact).where(
        ClientContact.id == contact_id, ClientContact.client_id == client.id,
        ClientContact.deleted_at.is_(None)))).scalar_one_or_none()
    if contact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Контакт не найден")
    return contact


@main.patch("/{client_id}/contacts/{contact_id}")
async def patch_contact(client_id: str, contact_id: str, payload: ContactPatch,
                        access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    contact = await _contact_or_404(db, c, contact_id)
    data = payload.model_dump(exclude_unset=True, exclude={"channels"})
    for k, v in data.items():
        if v is not None:
            setattr(contact, k, v.strip() if isinstance(v, str) else v)
    if payload.channels is not None:
        channels = await _set_channels(db, contact, payload.channels)
    else:
        channels = list((await db.execute(select(ClientContactChannel).where(
            ClientContactChannel.contact_id == contact.id))).scalars().all())
    if payload.is_primary:
        await _unset_primary(db, c.id, contact.id)
    await db.commit()
    return _contact_out(contact, channels)


@main.delete("/{client_id}/contacts/{contact_id}", status_code=204)
async def delete_contact(client_id: str, contact_id: str, access: acl.ClientAccess = Depends(_access),
                         db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    (await _contact_or_404(db, c, contact_id)).deleted_at = _now()
    await db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ deals


def _deal_out(d: ClientDeal, names: dict[str, str]) -> dict:
    return {"id": d.id, "title": d.title, "product": d.product, "kind": d.kind, "amount": d.amount,
            "status": d.status, "owner_id": d.owner_id, "owner_name": names.get(d.owner_id or "", ""),
            "closed_at": d.closed_at, "created_at": d.created_at}


@main.get("/{client_id}/deals")
async def list_deals(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    rows = (await db.execute(select(ClientDeal).where(
        ClientDeal.client_id == c.id, ClientDeal.deleted_at.is_(None)).order_by(ClientDeal.created_at.desc()))).scalars().all()
    names = await _names(db, {d.owner_id for d in rows})
    return [_deal_out(d, names) for d in rows]


@main.post("/{client_id}/deals", status_code=201)
async def create_deal(client_id: str, payload: DealIn, user: User = Depends(get_current_user),
                      access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    owner_id = payload.owner_id or user.id
    if owner_id != user.id:
        await _member_or_422(db, access, owner_id)
    d = ClientDeal(org_id=access.org_id, client_id=c.id, title=payload.title.strip(), product=payload.product,
                   kind=payload.kind, amount=payload.amount, status=payload.status, owner_id=owner_id,
                   closed_at=_now() if payload.status != "open" else None)
    db.add(d)
    kind_label = "новый продукт" if d.kind == "new_product" else "продление"
    await _log(db, c, user, f"Сделка «{d.title}» создана ({kind_label})", {"deal": "created"})
    await db.commit()
    return _deal_out(d, await _names(db, {d.owner_id}))


@main.patch("/{client_id}/deals/{deal_id}")
async def patch_deal(client_id: str, deal_id: str, payload: DealPatch, user: User = Depends(get_current_user),
                     access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    d = (await db.execute(select(ClientDeal).where(
        ClientDeal.id == deal_id, ClientDeal.client_id == c.id, ClientDeal.deleted_at.is_(None)))).scalar_one_or_none()
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сделка не найдена")
    old_status = d.status
    for k, v in payload.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(d, k, v)
    if d.status != old_status:
        d.closed_at = _now() if d.status != "open" else None
        await _log(db, c, user, f"Сделка «{d.title}»: статус {old_status} → {d.status}", {"deal": "status"})
    await db.commit()
    return _deal_out(d, await _names(db, {d.owner_id}))


# ------------------------------------------------------------------ timeline


def _interaction_out(i: ClientInteraction, names: dict[str, str]) -> dict:
    return {"id": i.id, "kind": i.kind, "source": i.source, "external_id": i.external_id,
            "occurred_at": i.occurred_at, "author_id": i.author_id, "author_name": names.get(i.author_id or "", ""),
            "contact_id": i.contact_id, "channel_id": i.channel_id, "body": i.body, "payload": i.payload}


@main.get("/{client_id}/interactions")
async def list_interactions(client_id: str, kind: str | None = None, before: datetime | None = None,
                            limit: int = 50, access: acl.ClientAccess = Depends(_access),
                            db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    conds = [ClientInteraction.client_id == c.id]
    if kind:
        conds.append(ClientInteraction.kind == kind)
    if before:
        conds.append(ClientInteraction.occurred_at < before)
    rows = (await db.execute(select(ClientInteraction).where(*conds).order_by(
        ClientInteraction.occurred_at.desc(), ClientInteraction.id).limit(max(1, min(limit, 200))))).scalars().all()
    names = await _names(db, {i.author_id for i in rows})
    return [_interaction_out(i, names) for i in rows]


@main.post("/{client_id}/interactions", status_code=201)
async def create_interaction(client_id: str, payload: InteractionIn, user: User = Depends(get_current_user),
                             access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    if payload.contact_id:
        await _contact_or_404(db, c, payload.contact_id)
    i = ClientInteraction(org_id=access.org_id, client_id=c.id, kind=payload.kind, source=payload.source,
                          external_id=payload.external_id, occurred_at=payload.occurred_at or _now(),
                          author_id=user.id, contact_id=payload.contact_id, channel_id=payload.channel_id,
                          body=payload.body, payload=payload.payload)
    db.add(i)
    await _commit(db, "Событие с таким внешним id уже есть")
    return _interaction_out(i, {user.id: user.name})


# ------------------------------------------------------------------ branches


def _branch_out(b: ClientBranch) -> dict:
    return {
        "id": b.id,
        "name": b.name,
        "address": b.address,
        "phone": b.phone,
        "position": b.position,
        "created_at": b.created_at,
    }


async def _branch_or_404(db: AsyncSession, client: Client, branch_id: str, org_id: str) -> ClientBranch:
    row = (
        await db.execute(
            select(ClientBranch).where(
                ClientBranch.id == branch_id,
                ClientBranch.client_id == client.id,
                ClientBranch.org_id == org_id,
                ClientBranch.deleted_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Филиал не найден")
    return row


@main.get("/{client_id}/branches")
async def list_branches(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    rows = (
        await db.execute(
            select(ClientBranch)
            .where(
                ClientBranch.client_id == c.id,
                ClientBranch.org_id == access.org_id,
                ClientBranch.deleted_at.is_(None),
            )
            .order_by(ClientBranch.position, ClientBranch.created_at)
        )
    ).scalars().all()
    return [_branch_out(b) for b in rows]


@main.post("/{client_id}/branches", status_code=201)
async def create_branch(
    client_id: str,
    payload: BranchIn,
    access: acl.ClientAccess = Depends(_access),
    db: AsyncSession = Depends(get_db),
):
    c = await acl.get_client(db, access, client_id, "write")
    pos = (
        await db.execute(
            select(func.coalesce(func.max(ClientBranch.position), -1))
            .select_from(ClientBranch)
            .where(ClientBranch.client_id == c.id, ClientBranch.deleted_at.is_(None))
        )
    ).scalar_one()
    row = ClientBranch(
        org_id=access.org_id,
        client_id=c.id,
        name=payload.name.strip(),
        address=(payload.address or "").strip(),
        phone=(payload.phone or "").strip(),
        position=int(pos) + 1,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _branch_out(row)


@main.patch("/{client_id}/branches/{branch_id}")
async def patch_branch(
    client_id: str,
    branch_id: str,
    payload: BranchPatch,
    access: acl.ClientAccess = Depends(_access),
    db: AsyncSession = Depends(get_db),
):
    c = await acl.get_client(db, access, client_id, "write")
    row = await _branch_or_404(db, c, branch_id, access.org_id)
    for k, v in payload.model_dump(exclude_unset=True).items():
        if v is not None:
            setattr(row, k, v.strip() if isinstance(v, str) else v)
    await db.commit()
    return _branch_out(row)


@main.delete("/{client_id}/branches/{branch_id}", status_code=204)
async def delete_branch(
    client_id: str,
    branch_id: str,
    access: acl.ClientAccess = Depends(_access),
    db: AsyncSession = Depends(get_db),
):
    c = await acl.get_client(db, access, client_id, "write")
    row = await _branch_or_404(db, c, branch_id, access.org_id)
    row.deleted_at = _now()
    equipment = (
        await db.execute(
            select(ClientEquipment).where(
                ClientEquipment.client_id == c.id,
                ClientEquipment.branch_id == row.id,
                ClientEquipment.deleted_at.is_(None),
            )
        )
    ).scalars().all()
    for item in equipment:
        item.branch_id = None
    await db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ equipment


def _equipment_out(e: ClientEquipment, *, branch_name: str | None = None) -> dict:
    return {
        "id": e.id,
        "product_id": e.product_id,
        "branch_id": e.branch_id,
        "branch_name": branch_name,
        "name": e.name,
        "model": e.model,
        "serial_number": e.serial_number,
        "status": e.status,
        "note": e.note,
        "source": e.source,
        "created_at": e.created_at,
    }


@main.get("/{client_id}/equipment")
async def list_equipment(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    rows = (await db.execute(
        select(ClientEquipment, Product.name, Product.variant, ClientBranch.name)
        .outerjoin(Product, (Product.org_id == ClientEquipment.org_id) & (Product.id == ClientEquipment.product_id))
        .outerjoin(ClientBranch, ClientBranch.id == ClientEquipment.branch_id)
        .where(ClientEquipment.client_id == c.id, ClientEquipment.org_id == access.org_id,
               ClientEquipment.deleted_at.is_(None))
        .order_by(ClientEquipment.created_at)
    )).all()
    return [
        {
            **_equipment_out(e, branch_name=branch_name),
            "product_name": " / ".join(part for part in (name, variant) if part) if name else None,
        }
        for e, name, variant, branch_name in rows
    ]


@main.post("/{client_id}/equipment", status_code=201)
async def create_equipment(client_id: str, payload: EquipmentIn, access: acl.ClientAccess = Depends(_access),
                           db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    if payload.product_id is not None:
        await require_active_product(db, access.org_id, payload.product_id)
    if payload.branch_id:
        await _branch_or_404(db, c, payload.branch_id, access.org_id)
    data = payload.model_dump()
    e = ClientEquipment(org_id=access.org_id, client_id=c.id, **data)
    db.add(e)
    await db.commit()
    branch_name = None
    if e.branch_id:
        branch = await db.get(ClientBranch, e.branch_id)
        branch_name = branch.name if branch else None
    return _equipment_out(e, branch_name=branch_name)


async def _equipment_or_404(db: AsyncSession, client: Client, equipment_id: str) -> ClientEquipment:
    e = (await db.execute(select(ClientEquipment).where(
        ClientEquipment.id == equipment_id, ClientEquipment.client_id == client.id,
        ClientEquipment.deleted_at.is_(None)))).scalar_one_or_none()
    if e is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Оборудование не найдено")
    return e


@main.patch("/{client_id}/equipment/{equipment_id}")
async def patch_equipment(client_id: str, equipment_id: str, payload: EquipmentPatch,
                          access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    e = await _equipment_or_404(db, c, equipment_id)
    if "product_id" in payload.model_fields_set and payload.product_id != e.product_id:
        if payload.product_id is not None:
            await require_active_product(db, access.org_id, payload.product_id)
        e.product_id = payload.product_id
    if "branch_id" in payload.model_fields_set:
        if payload.branch_id:
            await _branch_or_404(db, c, payload.branch_id, access.org_id)
        e.branch_id = payload.branch_id
    for k, v in payload.model_dump(exclude_unset=True).items():
        if k not in ("product_id", "branch_id") and v is not None:
            setattr(e, k, v)
    await db.commit()
    branch_name = None
    if e.branch_id:
        branch = await db.get(ClientBranch, e.branch_id)
        branch_name = branch.name if branch else None
    return _equipment_out(e, branch_name=branch_name)


@main.delete("/{client_id}/equipment/{equipment_id}", status_code=204)
async def delete_equipment(client_id: str, equipment_id: str, access: acl.ClientAccess = Depends(_access),
                           db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id, "write")
    (await _equipment_or_404(db, c, equipment_id)).deleted_at = _now()
    await db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ access grants


def _can_share(access: acl.ClientAccess, c: Client) -> bool:
    return access.can_manage or (c.owner_id == access.user_id and access.level != "read")


@main.get("/{client_id}/access")
async def list_grants(client_id: str, access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    if not _can_share(access, c):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    rows = (await db.execute(select(ClientAccessGrant).where(ClientAccessGrant.client_id == c.id))).scalars().all()
    names = await _names(db, {g.user_id for g in rows})
    return [{"user_id": g.user_id, "user_name": names.get(g.user_id, ""), "level": g.level} for g in rows]


@main.post("/{client_id}/access", status_code=201)
async def grant_access(client_id: str, payload: GrantIn, user: User = Depends(get_current_user),
                       access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    if not _can_share(access, c):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    await _member_or_422(db, access, payload.user_id)
    g = (await db.execute(select(ClientAccessGrant).where(
        ClientAccessGrant.client_id == c.id, ClientAccessGrant.user_id == payload.user_id))).scalar_one_or_none()
    if g is None:
        g = ClientAccessGrant(org_id=access.org_id, client_id=c.id, user_id=payload.user_id,
                              level=payload.level, granted_by=user.id)
        db.add(g)
    else:
        g.level = payload.level
    await audit.record(db, action="clients.grant", actor=user, org_id=access.org_id, entity_type="client",
                       entity_id=c.id, meta={"user_id": payload.user_id, "level": payload.level})
    await db.commit()
    return {"user_id": g.user_id, "level": g.level}


@main.delete("/{client_id}/access/{user_id}", status_code=204)
async def revoke_access(client_id: str, user_id: str, user: User = Depends(get_current_user),
                        access: acl.ClientAccess = Depends(_access), db: AsyncSession = Depends(get_db)):
    c = await acl.get_client(db, access, client_id)
    if not access.can_manage:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Отозвать доступ может только руководитель или администратор")
    await db.execute(delete(ClientAccessGrant).where(
        ClientAccessGrant.client_id == c.id, ClientAccessGrant.user_id == user_id))
    await audit.record(db, action="clients.revoke", actor=user, org_id=access.org_id, entity_type="client",
                       entity_id=c.id, meta={"user_id": user_id})
    await db.commit()
    return Response(status_code=204)


router.include_router(main)


# ------------------------------------------------------------------ engineer view (whitelist, from a task)


class TasksUnavailable(Exception):
    """Tasks could not confirm the link; fail closed."""


CardLookup = Callable[[Request, User, str, AsyncSession], Awaitable[dict | None]]
TASK_ID = r"^[A-Za-z0-9_-]{1,64}$"


async def _tasks_lookup(request: Request, user: User, task_id: str, db: AsyncSession) -> dict | None:
    """Ask Tasks, with the caller's own token, which client a card is linked to.

    Tasks applies its own org and department rules: a card the caller cannot
    open answers 404. Returns {client_id, is_assignee} or None.
    """
    auth = request.headers.get("authorization") or ""
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.cookies.get(access_cookie_name())
    if not token:
        return None
    url = f"{settings.tasks_api_url.rstrip('/')}/api/cards/{task_id}/client-link"
    # Tasks picks the department board from the signed workspace context; without it an engineer would look at the wrong board.
    context, _ = await tasks_workspace_token(db, user)
    try:
        async with httpx.AsyncClient(timeout=5.0) as http:
            resp = await http.get(url, headers={"authorization": f"Bearer {token}", "x-workspace-context": context})
    except httpx.HTTPError:
        raise TasksUnavailable from None
    if resp.status_code in (401, 403, 404):
        return None
    if resp.status_code != 200:
        raise TasksUnavailable
    data = resp.json()
    return data if isinstance(data, dict) else None


def card_lookup() -> CardLookup:
    return _tasks_lookup


async def _deny_engineer(db: AsyncSession, user: User, slug: str, client_id: str, task_id: str, reason: str):
    await audit.record(db, action="clients.engineer_view_denied", actor=user, org_id=slug,
                       entity_type="client", entity_id=client_id, meta={"task_id": task_id, "reason": reason})
    await db.commit()
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено")


@router.get("/clients/{client_id}/engineer-view")
async def engineer_view(
    client_id: str,
    request: Request,
    task_id: str = Query(pattern=TASK_ID),
    user: User = Depends(require_modules("board")),
    db: AsyncSession = Depends(get_db),
    lookup: CardLookup = Depends(card_lookup),
):
    """Trimmed client view for engineers: a fixed whitelist, only through a task.

    Granted only when Tasks confirms that the given task is open to the caller,
    is linked to exactly this client and is assigned to the caller. Every other
    case (no task, other client, not assigned, other org, no such client)
    answers the same 404 and is written to the audit log.
    """
    slug = (user.org_id or "").strip()
    try:
        link = await lookup(request, user, task_id, db)
    except TasksUnavailable:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Не удалось проверить заявку, попробуйте позже") from None
    if not slug or not link or link.get("client_id") != client_id or link.get("is_assignee") is not True:
        await _deny_engineer(db, user, slug, client_id, task_id, "task")
    c = (await db.execute(select(Client).where(
        Client.id == client_id, Client.org_id == slug, Client.deleted_at.is_(None)))).scalar_one_or_none()
    if c is None:
        await _deny_engineer(db, user, slug, client_id, task_id, "client")
    await audit.record(db, action="clients.engineer_view", actor=user, org_id=slug,
                       entity_type="client", entity_id=c.id, meta={"task_id": task_id})
    await db.commit()
    defs = await _active_defs(db, slug)
    contacts = (await _contacts_out(db, [c.id]))[c.id]
    equipment = (await db.execute(select(ClientEquipment).where(
        ClientEquipment.client_id == c.id, ClientEquipment.deleted_at.is_(None)).order_by(ClientEquipment.created_at))).scalars().all()
    return {
        "id": c.id, "name": c.name, "inn": c.inn, "status": c.status,
        "contacts": [
            {"name": ct["name"], "position": ct["position"],
             "phones": [ch["value"] for ch in ct["channels"] if ch["kind"] == "phone"]}
            for ct in contacts
        ],
        "equipment": [{"id": e.id, "name": e.name, "model": e.model, "serial_number": e.serial_number, "status": e.status}
                      for e in equipment],
        "custom": [
            {"key": d.key, "label": d.label, "type": d.type, "value": (c.custom or {})[d.key]}
            for d in defs.values() if d.engineer_visible and (c.custom or {}).get(d.key) is not None
        ],
    }
