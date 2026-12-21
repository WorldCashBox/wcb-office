from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Product, ProductPlacement


async def require_active_product(
    db: AsyncSession, org_id: str, product_id: str
) -> Product:
    product = await db.scalar(
        select(Product).where(
            Product.org_id == org_id,
            Product.id == product_id,
            Product.archived_at.is_(None),
        )
    )
    if product is None:
        raise HTTPException(404, "Товар не найден")
    return product


async def save_local_product(db: AsyncSession, org: str, values: dict, *,
                             product_id: str | None = None, expected: int | None = None) -> Product:
    try:
        if product_id is None:
            row = Product(org_id=org, **values)
            db.add(row)
        else:
            if "archived_at" in values:
                await db.scalar(select(Product.id).where(
                    Product.org_id == org, Product.id == product_id).with_for_update())
                if await db.scalar(select(ProductPlacement.product_id).where(
                        ProductPlacement.org_id == org, ProductPlacement.product_id == product_id)):
                    raise HTTPException(409, "Сначала проверьте и отсоедините размещения в Sites.")
            row = await db.scalar(
                update(Product).where(
                    Product.org_id == org, Product.id == product_id, Product.source_site.is_(None),
                    Product.archived_at.is_(None), Product.source_revision == expected,
                ).values(**values, source_revision=Product.source_revision + 1).returning(Product)
            )
            if row is None:
                current = await require_active_product(db, org, product_id)
                if current.source_site is not None:
                    raise HTTPException(409, "Карточка обновляется из Sites")
                raise HTTPException(409, "Товар уже изменён. Обновите список.")
        await db.commit()
        return row
    except IntegrityError as exc:
        await db.rollback()
        if ("uq_products_local_sbis" in str(exc.orig)
                or "products.org_id, products.sbis_id" in str(exc.orig)):
            raise HTTPException(409, "ID СБИС уже связан с другим товаром Office") from None
        if "uq_products_local_code" not in str(exc.orig):
            raise
        raise HTTPException(409, "Товар с таким кодом уже есть в организации") from None
