"""Office product -> site draft. Publication stays under Sites control."""
from collections import Counter
from decimal import Decimal
import re
from uuid import UUID

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditEvent, Product, ProductPlacement
from app.services.product_exchange import Price, Stock
from app.services.products_inventory import lock_inventory


class DraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    expected_revision: int = Field(strict=True, ge=1)
    category: str | None = Field(default=None, pattern=r"^[a-z0-9_]{1,64}$")
    description: str | None = Field(default=None, min_length=1, max_length=20000)
    apply: bool = Field(default=False, strict=True)
    site_revision: UUID | None = None
    recover_entry: UUID | None = None
    image: str | None = Field(default=None, max_length=512, pattern=r"^/images/[a-zA-Z0-9_./-]+$")


async def sites_api(client, path, body=None, *, missing=False):
    try:
        response = await (client.get(path) if body is None else client.post(path, json=body))
        if missing and response.status_code == 404:
            return None
        if response.status_code in (401, 403, 404, 409, 422):
            raise HTTPException(response.status_code, "Sites отклонил запрос. Проверьте доступ, каталог и версию карточки.")
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Не удалось подтвердить ответ Sites. Повторите сверку.") from None


def identity(card, site):
    try:
        head = card["current_revision"]
        payload = head["payload"]
        key = payload["id"]
        if (card["site_key"] != site or card["content_type"] != "product" or card["schema_version"] != 1
                or card["entry_key"] != "product:" + key or not re.fullmatch(r"[a-zA-Z0-9._:-]{1,128}", key)
                or key in (".", "..")
                or not isinstance(head["number"], int) or not isinstance(payload["name"], str)):
            raise ValueError
        return str(UUID(card["id"])), str(UUID(head["id"])), payload
    except (KeyError, TypeError, ValueError, AttributeError):
        raise HTTPException(502, "Неверная карточка в ответе Sites.") from None


def draft_payload(product, current, body, site=None):
    if body.image and (site != "evobox" or current is not None or ".." in body.image):
        raise HTTPException(422, "Фото задаётся при создании карточки EvoBox. Проверьте путь.")
    if current is None:
        if not body.category or not body.description:
            raise HTTPException(422, "Для новой карточки нужны категория и описание.")
        result = dict(id="office-" + product.id, category=body.category, description=body.description,
                      features=[], gallery=[])
        if site == "evobox":
            if not body.image or not body.description.strip():
                raise HTTPException(422, "Для EvoBox нужны описание и фотография.")
            result["image"] = body.image
            result["storefront"] = {
                "specOrder": list(product.specifications or {}), "hasGallery": False,
                "evobox": {"slug": result["id"], "status": "current", "sourceUrl": "",
                           "shortDescription": body.description[:240].strip()},
            }
    else:
        if body.category or body.description:
            raise HTTPException(422, "Описание и категорию существующей карточки изменяйте в Sites.")
        result = current.copy()
    result["name"] = product.name
    for field, value in (("price", product.price), ("stock", product.stock), ("variantLabel", product.variant)):
        if value is None:
            result.pop(field, None)
        elif isinstance(value, Decimal):
            if Decimal(str(float(value))) != value:
                raise HTTPException(422, "Значение потеряет точность при передаче в Sites.")
            # Sites signs canonical JSON. JS serializes whole amounts without ".0".
            result[field] = int(value) if value == value.to_integral_value() else float(value)
        else:
            result[field] = value
    if product.stock is not None:
        result["inStock"] = product.stock > 0
    elif current:
        result.pop("inStock", None)
    if current and (current.get("stock") != result.get("stock") or current.get("sbisId") is not None):
        result.pop("stockUpdatedAt", None)
    if product.specifications:
        result["specifications"] = product.specifications
    else:
        result.pop("specifications", None)
    return result


async def prepare_draft(db: AsyncSession, client, org, site, pid, actor, body: DraftRequest):
    if body.apply:
        await lock_inventory(db, org, site)
    query = select(Product).where(Product.org_id == org, Product.id == pid,
                                  Product.archived_at.is_(None), Product.source_site.is_(None))
    product = await db.scalar(query.with_for_update() if body.apply else query)
    if not product:
        raise HTTPException(404, "Самостоятельный товар Office не найден.")
    if product.source_revision != body.expected_revision:
        raise HTTPException(409, "Версия Office изменилась.")
    link = await db.get(ProductPlacement, (org, site, pid))
    key = link.card_key if link else "office-" + pid
    base = f"sites/{site}/products"
    path = base + "/" + key
    card = await sites_api(client, path, missing=True)
    revision = current = None
    if card is not None:
        entry, revision, current = identity(card, site)
        if current["id"] != key or (link and link.entry_id != entry):
            raise HTTPException(409, "Код занят или изменился источник карточки. Нужна сверка.")
        if current.get("sbisId") is not None:
            if not link or (org, site) != ("wcb", "worldcashbox"):
                raise HTTPException(409, "Карточка связана с СБИС.")
            controls = await sites_api(client, f"sites/{site}/catalog/control")
            info = controls.get("items", {}).get(entry, {})
            if (info.get("revision") != revision or info.get("mode") != "off"
                    or info.get("source") or info.get("pending") or info.get("archived")):
                raise HTTPException(409, "Проверьте версию и отключите обмен СБИС в карточке Sites.")
        if not link:
            head = card["current_revision"]
            if (card.get("website_visible") is not False or head["number"] != 1
                    or head.get("created_by") != actor or draft_payload(product, None, body, site) != current):
                raise HTTPException(409, "Код уже занят другой карточкой.")
            if not body.apply:
                return dict(product_id=pid, site_key=site, card_key=key, expected_revision=product.source_revision,
                            site_revision=revision, recover_entry=entry, changes={}, applied=False)
            if str(body.recover_entry) != entry:
                raise HTTPException(409, "Подтвердите восстановление связи с черновиком.")
    elif link:
        raise HTTPException(409, "Связанная карточка недоступна. Проверьте архив Sites.")
    if body.recover_entry and (link or not card):
        raise HTTPException(409, "Состояние черновика изменилось.")
    payload = draft_payload(product, current if link else None, body, site)
    changed = {k: {"before": (current or {}).get(k), "after": payload.get(k)}
               for k in sorted(set(current or {}) | set(payload)) if (current or {}).get(k) != payload.get(k)}
    result = dict(product_id=pid, site_key=site, card_key=key, expected_revision=product.source_revision,
                  site_revision=revision, changes=changed, applied=False)
    if not body.apply:
        return result
    if (str(body.site_revision) if body.site_revision else None) != revision:
        raise HTTPException(409, "Повторите сверку с текущей версией Sites.")
    if changed:
        reply = await sites_api(client, path + "/revisions" if link else base,
                                {"base_revision_id": revision, "payload": payload})
        card = await sites_api(client, path)
        entry, revision, actual = identity(card, site)
        if (not isinstance(reply, dict) or reply.get("id") != revision or actual != payload
                or (link and link.entry_id != entry) or (not link and card.get("website_visible") is not False)):
            raise HTTPException(409, "Проверьте результат записи в Sites перед повторной отправкой.")
    if not link:
        link = ProductPlacement(org_id=org, site_key=site, product_id=pid, card_key=key, entry_id=entry)
        db.add(link)
    link.site_revision = revision
    link.office_revision = product.source_revision
    db.add(AuditEvent(org_id=org, actor_id=actor, action="product.draft", entity_type="product",
                      entity_id=pid, meta=dict(site=site, entry=entry, revision=revision)))
    await db.commit()
    return dict(result, applied=True, site_revision=revision, entry_id=entry)


async def detach_archived(db, client, org, site, pid, actor, entry_id):
    await lock_inventory(db, org, site)
    link = await db.get(ProductPlacement, (org, site, pid), with_for_update=True)
    if not link or link.entry_id != str(entry_id):
        raise HTTPException(409, "Размещение изменилось.")
    controls = await sites_api(client, f"sites/{site}/catalog/control")
    state = controls.get("items", {}).get(link.entry_id) if isinstance(controls, dict) else None
    if not state or not state.get("archived"):
        raise HTTPException(409, "Сначала переместите карточку витрины в корзину Sites.")
    db.add(AuditEvent(org_id=org, actor_id=actor, action="product.detach", entity_type="product",
                      entity_id=pid, meta=dict(site=site, entry=link.entry_id)))
    await db.delete(link)
    await db.commit()
    return {"detached": True}


class Transfer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: UUID
    entry_id: UUID
    site_revision: UUID


class BatchItem(Transfer):
    control_version: str = Field(min_length=1, max_length=128)


class TransferBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[BatchItem] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def unique_targets(self):
        for field in ("entry_id", "product_id"):
            if len({getattr(item, field) for item in self.items}) != len(self.items):
                raise ValueError("Повтор товара в пакете")
        return self


def transferable_fields(value):
    specs = value.get("specifications", {})
    if (not isinstance(specs, dict) or len(specs) > 64
            or any(not isinstance(v, str) or not v.strip() or not k.strip() or len(k) > 120 or len(v) > 1000
                   for k, v in specs.items())):
        raise ValueError
    return dict(code=value["id"], name=value["name"], variant=value.get("variantLabel"),
                specifications=specs, price=TypeAdapter(Price | None).validate_python(value.get("price")),
                stock=TypeAdapter(Stock | None).validate_python(value.get("stock")))


async def migration_preview(db, client, org, site, *, transfer: Transfer | TransferBatch | None = None,
                            actor=None, prepare=False):
    batch = isinstance(transfer, TransferBatch)
    if prepare and (not batch or (org, site) != ("wcb", "worldcashbox")):
        raise HTTPException(403, "Подготовка разрешена только для WorldCashBox.")
    targets = {str(t.entry_id): t for t in (transfer.items if batch else [transfer] if transfer else [])}
    if transfer:
        await lock_inventory(db, org, site)
    rows = await sites_api(client, f"sites/{site}/products")
    controls = await sites_api(client, f"sites/{site}/catalog/control")
    if not isinstance(rows, list) or not isinstance(controls, dict) or not isinstance(controls.get("items"), dict):
        raise HTTPException(502, "Не удалось сверить состав каталога.")
    cards = [identity(row, site) for row in rows]
    if len({entry for entry, _, _ in cards}) != len(cards):
        raise HTTPException(502, "Выгрузка содержит повторяющиеся ID.")
    products = (await db.scalars(select(Product).where(Product.org_id == org))).all()
    imported = {p.source_id: p for p in products if p.source_site == site}
    bound = {p.entry_id: p.product_id for p in (await db.scalars(select(ProductPlacement).where(
        ProductPlacement.org_id == org, ProductPlacement.site_key == site))).all()}
    local = [p for p in products if not p.source_site and not p.archived_at]
    local_keys = {"office-" + p.id for p in local}
    codes = Counter([p.code.casefold() for p in local] + [v["id"].casefold() for _, _, v in cards])
    sbis = Counter([p.sbis_id for p in local if p.sbis_id] +
                   [str(v["sbisId"]) for _, _, v in cards if v.get("sbisId") is not None])
    report = []
    selected = {}
    for row, (entry, rev, value) in zip(rows, cards):
        p = imported.get(entry)
        info = controls["items"].get(entry, {})
        reasons = []
        if value["id"] in local_keys and entry not in bound:
            reasons.append("unresolved_draft")
        if not p or p.archived_at:
            reasons.append("missing_projection")
        elif p.source_revision != row["current_revision"]["number"]:
            reasons.append("stale_projection")
        if controls.get("can_link") is not True or info.get("revision") != rev:
            reasons.append("unverified_version")
        if info.get("source") or info.get("linked_sites"):
            reasons.append("linked_group")
        if info.get("archived"):
            reasons.append("archived")
        try:
            fields = transferable_fields(value)
        except ValueError:
            reasons.append("incompatible_fields")
        if info.get("pending"):
            reasons.append("pending_review")
        if codes[value["id"].casefold()] > 1:
            reasons.append("duplicate_code")
        if p and p.sbis_id and value.get("sbisId") is None:
            reasons.append("sbis_cutover")
        legacy = value.get("sbisId") is not None
        can_prepare = False
        if legacy:
            ref = str(value["sbisId"])
            if sbis[ref] > 1:
                reasons.append("duplicate_sbis")
            elif ((org, site) != ("wcb", "worldcashbox") or not ref.strip() or not p or p.sbis_id != ref):
                reasons.append("sbis_cutover")
            elif info.get("mode") != "off":
                can_prepare = not reasons and bool(info.get("version")) and entry not in bound
                reasons.append("sbis_cutover")
        status = "placed" if entry in bound else "review" if reasons else "candidate"
        target = targets.get(entry)
        if (target and (can_prepare if prepare else status == "candidate")
                and str(target.site_revision) == rev and str(target.product_id) == p.id
                and (not batch or target.control_version == info.get("version"))):
            selected[p.id] = (target, fields, row["current_revision"]["number"], p.sbis_id)
        report.append(dict(entry_id=entry, site_revision=rev, card_key=value["id"], name=value["name"],
                           control_version=info.get("version"), can_prepare=can_prepare,
                           product_id=bound.get(entry) or (p.id if p else None), status=status,
                           reasons=[] if status == "placed" else reasons))
    if transfer:
        if len(selected) != len(targets):
            raise HTTPException(409, "Состав пакета изменился. Повторите сверку.")
        if prepare:
            return await sites_api(client, f"sites/{site}/catalog/control/prepare-transfer", {
                "items": [dict(entry_id=str(t.entry_id), revision=str(t.site_revision),
                               version=t.control_version) for t in targets.values()]})
        locked = (await db.scalars(select(Product).where(
            Product.org_id == org, Product.id.in_(selected.keys())).order_by(Product.id)
            .execution_options(populate_existing=True).with_for_update())).all()
        if len(locked) != len(selected):
            raise HTTPException(409, "Товар недоступен.")
        for product in locked:
            target, _, number, legacy_id = selected[product.id]
            if (product.source_site != site or product.source_id != str(target.entry_id)
                    or product.source_revision != number or product.archived_at or product.sbis_id != legacy_id):
                raise HTTPException(409, "Источник товара изменился.")
        results = []
        for product in locked:
            target, fields, number, legacy_id = selected[product.id]
            results.append(stage_transfer(db, org, site, actor, product, target, fields, number, legacy_id))
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            raise HTTPException(409, "Товар или размещение уже существует.") from None
        return dict(transferred=len(results), items=results) if batch else results[0]
    ids = {e for e, _, _ in cards}
    missing = [p.id for e, p in imported.items() if not p.archived_at and e not in ids]
    missing.extend(pid for e, pid in bound.items() if e not in ids)
    return dict(site_key=site, counts=Counter(r["status"] for r in report), items=report, missing=missing)


def stage_transfer(db, org, site, actor, product, transfer, fields, number, legacy_id):
    product.exchange_mode = "off"
    if legacy_id:
        # A Sites code is not a verified Retail ID. Keep it only in Sites.
        product.sbis_id = None
        fields["stock"] = None
    for key, value in fields.items():
        setattr(product, key, value)
    product.source_site = product.source_id = None
    product.source_revision += 1
    db.add(ProductPlacement(org_id=org, site_key=site, product_id=product.id, card_key=product.code,
                            entry_id=str(transfer.entry_id), site_revision=str(transfer.site_revision),
                            office_revision=number if legacy_id else product.source_revision))
    db.add(AuditEvent(org_id=org, actor_id=actor, action="product.transfer", entity_type="product",
                      entity_id=product.id, meta=dict(site=site, entry=str(transfer.entry_id),
                                                     revision=str(transfer.site_revision))))
    return dict(product_id=product.id, local_revision=product.source_revision, site_key=site)
