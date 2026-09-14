#!/usr/bin/env python3
"""One-off backfill of finance_day_logs from Beget / Reg.ru statements (Cursor = 0)."""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import date, datetime, UTC
from pathlib import Path
from uuid import uuid4

# Allow running from /opt/wcb-office
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))
os.chdir(ROOT)
os.environ.setdefault("PYTHONPATH", str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import FinanceDayLog  # noqa: E402

# (day, beget_balance, beget_month_net_spend, regru_balance, regru_unpaid, note)
# beget_month = net service spend for that month (charges − discounts; top-ups excluded)
# Cursor deferred → 0
ROWS: list[tuple[date, float | None, float, float | None, float, str]] = [
    # 2025
    (date(2025, 8, 28), 0.0, 179.0, None, 0.0, "beget statement"),
    (date(2025, 9, 29), -34.20, 34.20, 131.0, 0.0, "beget+regru statement"),
    (date(2025, 11, 30), 897.40, 68.40, 131.0, 0.0, "beget statement"),
    (date(2025, 12, 29), -85.50, 982.90, 131.0, 0.0, "beget statement"),
    # 2026
    (date(2026, 1, 31), 452.20, 1002.30, 131.0, 0.0, "beget statement"),
    (date(2026, 2, 28), 20180.62, 1651.58, 131.0, 0.0, "beget statement"),
    (date(2026, 3, 31), 18252.31, 2562.11, 91.0, 0.0, "beget+regru statement"),
    (date(2026, 4, 30), 11934.01, 6318.30, 91.0, 0.0, "beget statement"),
    (date(2026, 5, 31), 3290.90, 8643.11, 91.0, 0.0, "beget statement"),
    (date(2026, 6, 30), 2777.60, 8983.30, 0.0, 0.0, "beget+regru statement"),
    (date(2026, 7, 31), 2870.49, 8377.11, 0.0, 0.0, "beget statement"),
    (date(2026, 8, 31), 2536.38, 7664.11, 0.0, 0.0, "beget statement"),
    (date(2026, 9, 14), 6495.04, 7325.0, 0.0, 0.0, "beget plan rate (account user_rate_month)"),
]

ORG = "wcb"


async def main() -> None:
    async with SessionLocal() as db:
        for day, beget_bal, beget_month, regru_bal, regru_unpaid, note in ROWS:
            row = (
                await db.execute(
                    select(FinanceDayLog).where(FinanceDayLog.org_id == ORG, FinanceDayLog.day == day)
                )
            ).scalar_one_or_none()
            if not row:
                row = FinanceDayLog(id=str(uuid4()), org_id=ORG, day=day)
                db.add(row)
            row.beget_balance = beget_bal
            row.beget_month = round(beget_month, 2)
            row.regru_balance = regru_bal
            row.regru_unpaid = regru_unpaid
            row.cursor_month = 0.0
            row.total_month = round(beget_month, 2)
            row.source = "manual"
            row.error = note[:500]
            row.updated_at = datetime.now(UTC)
            print(f"upsert {day} beget_month={beget_month} bal={beget_bal} regru={regru_bal}")
        await db.commit()
    print("done", len(ROWS), "rows")


if __name__ == "__main__":
    asyncio.run(main())
