"""Copy Office inbox history into Notify (silent: no Telegram/agent deliveries). Safe to re-run.

Run before switching the bell to Notify (NOTIFY_INBOX=true):
    PYTHONPATH=apps/api python scripts/backfill_notify.py

Rows already forwarded live are matched by idempotency key; for those, a read state set in
Office after forwarding is copied over, so nothing flips back to unread after the switch.
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "apps" / "api"
for p in (API, ROOT):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import Notification, User  # noqa: E402
from app.services import notify_client  # noqa: E402


@notify_client.lifespan()
async def main() -> None:
    if not notify_client.configured():
        raise SystemExit("NOTIFY_URL / NOTIFY_PRODUCER_SECRET are not set")
    imported = already = marked = failed = 0
    async with SessionLocal() as db:
        rows = (
            await db.execute(
                select(Notification, User.email)
                .join(User, User.id == Notification.user_id)
                .order_by(Notification.created_at)
            )
        ).all()
    for n, email in rows:
        try:
            result = await notify_client.request(
                "POST",
                "/v1/events",
                {
                    "org_id": n.org_id,
                    "recipients": [email],
                    "kind": f"office.{n.source or 'system'}",
                    "title": n.title,
                    "body": n.body,
                    "priority": n.priority if n.priority in ("low", "normal", "high") else "normal",
                    "entity_url": n.entity_url,
                    # same rule as notify_client.forward_event, so live-forwarded rows match
                    "idempotency_key": n.idempotency_key or n.id,
                    "silent": True,
                    "created_at": n.created_at.isoformat() if n.created_at else None,
                    "read_at": n.read_at.isoformat() if n.read_at else None,
                },
            )
            item = result["results"][0]
            if item["created"]:
                imported += 1
            else:
                already += 1
                if n.read_at is not None:
                    path = notify_client.user_path(
                        n.org_id, email, f"/notifications/{item['id']}/read"
                    )
                    await notify_client.request("POST", path)
                    marked += 1
        except Exception as exc:  # noqa: BLE001 — report and continue
            failed += 1
            print(f"skip {n.id}: {type(exc).__name__}")
    print(f"imported={imported} already_there={already} read_synced={marked} failed={failed}")


if __name__ == "__main__":
    asyncio.run(main())
