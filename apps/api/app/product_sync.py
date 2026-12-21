"""One scheduled WCB Retail snapshot. Preview unless explicitly enabled."""
import argparse
import asyncio
import json
import os
from decimal import Decimal

from sqlalchemy import select

from app.database import SessionLocal
from app.desk.services.saby_catalog_sync import fetch_product_rows
from app.models import Product
from app.services.product_exchange import EXCHANGE_FIELDS, ExchangeItem, RetailRow, allowed_changes


def version(rows):
    return {p.id: (p.sbis_id, p.source_revision, p.exchange_mode) for p in rows}


async def sync(sessions, point_id, *, apply=False):
    # The Desk credentials belong exclusively to WCB.
    query = select(Product).where(
        Product.org_id == "wcb", Product.archived_at.is_(None), Product.sbis_id.is_not(None)
    ).order_by(Product.id)
    async with sessions() as db:
        initial = version((await db.scalars(query)).all())

    raw = await fetch_product_rows(point_id)
    if not raw:
        raise ValueError("empty snapshot")
    incoming = {}
    negative = 0
    for data in raw:
        balance = data.get("balance")
        if isinstance(balance, str):
            balance = balance.strip().replace("\xa0", "").replace(" ", "").replace(",", ".")
        if balance not in (None, "") and Decimal(str(balance)) < 0:
            negative += 1
            data = {**data, "balance": None}
        item = RetailRow.model_validate(data)
        if item.id in incoming:
            raise ValueError("duplicate Retail ID")
        incoming[item.id] = item

    report = dict(point_id=point_id, apply=apply, received=len(raw), negative_skipped=negative, sites_matches=0,
                  disabled=0, missing=0, empty=0, unchanged=0, changed=0, updated=0)
    async with sessions.begin() as db:
        rows = (await db.scalars(query.with_for_update() if apply else query)).all()
        if apply and version(rows) != initial:
            raise RuntimeError("catalog changed during download")
        report["unmatched"] = len(incoming.keys() - {p.sbis_id for p in rows})
        for row in rows:
            item = incoming.get(row.sbis_id)
            if row.source_site is not None:
                report["sites_matches"] += int(item is not None)
                continue
            if row.exchange_mode not in EXCHANGE_FIELDS:
                report["disabled"] += 1
                continue
            if item is None:
                report["missing"] += 1
                continue
            values = {"price": item.cost, "stock": item.balance}
            if all(values[key] is None for key in EXCHANGE_FIELDS[row.exchange_mode]):
                report["empty"] += 1
                continue
            changes = allowed_changes(row, ExchangeItem(
                sbis_id=item.id, stock=item.balance, price=item.cost))
            if not changes:
                report["unchanged"] += 1
                continue
            report["changed"] += 1
            if apply:
                for key, value in changes.items():
                    setattr(row, key, value)
                row.source_revision += 1
                report["updated"] += 1
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    point = os.getenv("PRODUCTS_WCB_RETAIL_POINT_ID", "")
    if not point.isascii() or not point.isdecimal() or int(point) < 1:
        parser.error("Set PRODUCTS_WCB_RETAIL_POINT_ID to the verified WCB point ID")
    try:
        print(json.dumps(asyncio.run(sync(SessionLocal, int(point), apply=args.apply))))
    except Exception as exc:
        # Upstream exceptions may include private response bodies.
        parser.exit(1, f"Retail sync failed ({type(exc).__name__})\n")
