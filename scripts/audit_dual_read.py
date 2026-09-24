"""Read-only dual-read audit across live users (Slice 3 ops check)."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "apps" / "api"
sys.path.insert(0, str(API))
sys.path.insert(0, str(ROOT))

from app.database import SessionLocal  # noqa: E402
from app.tenant import audit_all_live_users  # noqa: E402


async def main() -> int:
    async with SessionLocal() as db:
        report = await audit_all_live_users(db)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["mismatched_users"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
