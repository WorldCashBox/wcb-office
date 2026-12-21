"""Explicit, tenant-scoped SBIS batches. No catalog creation or fuzzy matching."""
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Product

Price = Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2, allow_inf_nan=False)]
Stock = Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=3, allow_inf_nan=False)]
SbisId = Annotated[str, Field(min_length=1, max_length=128)]
Mode = Literal["off", "price", "stock", "price_stock"]
EXCHANGE_FIELDS = {"price": ("price",), "stock": ("stock",), "price_stock": ("stock", "price")}


class ExchangeItem(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    sbis_id: SbisId
    price: Price | None = None
    stock: Stock | None = None
    product_id: UUID | None = None
    expected_revision: int | None = Field(default=None, strict=True, ge=1)

    @model_validator(mode="after")
    def has_values(self):
        if self.price is None and self.stock is None:
            raise ValueError("Укажите цену или остаток")
        return self


class ExchangeBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    apply: bool = Field(default=False, strict=True)
    items: list[ExchangeItem] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def check_batch(self):
        if len({item.sbis_id for item in self.items}) != len(self.items):
            raise ValueError("ID СБИС повторяется в пакете")
        if self.apply and any(not item.product_id or not item.expected_revision for item in self.items):
            raise ValueError("Для записи нужны ID и версия каждого товара Office")
        return self


class RetailRow(BaseModel):
    """Raw Saby Retail product, before the CRM mapper replaces missing values with zero."""

    id: SbisId
    cost: Price | None = None
    balance: Stock | None = None

    @field_validator("id", mode="before")
    @classmethod
    def normalize_id(cls, value):
        if type(value) is int:
            return str(value)
        return value.strip() if isinstance(value, str) else value

    @field_validator("cost", "balance", mode="before")
    @classmethod
    def normalize_number(cls, value):
        if isinstance(value, str):
            return value.strip().replace("\xa0", "").replace(" ", "").replace(",", ".") or None
        return value


class RetailPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[RetailRow] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def check_rows(self):
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("ID СБИС повторяется в выгрузке")
        if any(item.cost is None and item.balance is None for item in self.items):
            raise ValueError("Выгрузка должна содержать товары с ценой или остатком")
        return self

    def as_batch(self):
        return ExchangeBatch(items=[ExchangeItem(sbis_id=r.id, price=r.cost, stock=r.balance)
                                    for r in self.items])


def allowed_changes(row: Product, item: ExchangeItem):
    return {key: getattr(item, key) for key in EXCHANGE_FIELDS.get(row.exchange_mode, ())
            if getattr(item, key) is not None and getattr(item, key) != getattr(row, key)}


async def exchange(db: AsyncSession, org: str, batch: ExchangeBatch):
    query = select(Product).where(
        Product.org_id == org, Product.source_site.is_(None), Product.archived_at.is_(None),
        Product.sbis_id.in_([item.sbis_id for item in batch.items]),
    ).order_by(Product.id)
    rows = await db.scalars(query.with_for_update() if batch.apply else query)
    products = {p.sbis_id: p for p in rows}
    report, updates = [], []
    for item in batch.items:
        row = products.get(item.sbis_id)
        if not row or row.exchange_mode not in EXCHANGE_FIELDS:
            if batch.apply:
                raise HTTPException(409, "Состав обмена изменился. Повторите сверку.")
            report.append({"sbis_id": item.sbis_id, "status": "disabled" if row else "unmatched"})
            continue
        if batch.apply and (str(item.product_id) != row.id or item.expected_revision != row.source_revision):
            raise HTTPException(409, "Версия или привязка товара изменилась. Повторите сверку.")
        changes = allowed_changes(row, item)
        report.append(dict(sbis_id=item.sbis_id, product_id=row.id, name=row.name,
                           expected_revision=row.source_revision, status="changed" if changes else "unchanged",
                           before={key: str(getattr(row, key)) if getattr(row, key) is not None else None
                                   for key in changes},
                           changes={key: str(value) for key, value in changes.items()}))
        if changes:
            updates.append((row, changes))
    if batch.apply:
        for row, changes in updates:
            for key, value in changes.items():
                setattr(row, key, value)
            row.source_revision += 1
        await db.commit()
    result = {"updated": len(updates) if batch.apply else 0, "items": report}
    if not batch.apply:
        result["proposed_items"] = [
            dict(product_id=item["product_id"], sbis_id=item["sbis_id"],
                 expected_revision=item["expected_revision"], **item["changes"])
            for item in report if item["status"] == "changed"
        ]
    return result
