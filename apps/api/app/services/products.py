from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Product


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
