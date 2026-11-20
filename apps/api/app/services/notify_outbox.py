"""Re-send notifications that were stored locally because Notify was unreachable."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select

from app.config import settings
from app.database import SessionLocal
from app.models import Notification, User
from app.services import notify_client

log = logging.getLogger("office.notify_outbox")

SWEEP_EVERY_SEC = 300
MAX_AGE = timedelta(days=7)
BATCH = 100


async def resend_outbox() -> int:
    """Push unforwarded rows to Notify (idempotent by key). Returns how many were sent."""
    if not (settings.notify_inbox and notify_client.configured()):
        return 0
    sent = 0
    async with SessionLocal() as db:
        rows = (
            await db.execute(
                select(Notification, User.email)
                .join(User, User.id == Notification.user_id)
                .where(
                    Notification.forwarded_at.is_(None),
                    or_(Notification.created_at > datetime.now(UTC) - MAX_AGE, Notification.source == "maintenance"),
                )
                .order_by(Notification.created_at)
                .limit(BATCH)
            )
        ).all()
        for n, email in rows:
            try:
                await notify_client.send_event(
                    {
                        "org_id": n.org_id,
                        "recipients": [email],
                        "kind": f"office.{n.source or 'system'}",
                        "title": n.title,
                        "body": n.body,
                        "priority": n.priority if n.priority in ("low", "normal", "high") else "normal",
                        "entity_url": n.entity_url,
                        "idempotency_key": n.idempotency_key or n.id,
                        "created_at": n.created_at.isoformat() if n.created_at else None,
                        **({"read_at": n.read_at.isoformat(), "silent": True} if n.read_at else {}),
                    }
                )
            except Exception:  # noqa: BLE001 — Notify still down; try next round
                log.warning("outbox resend failed, will retry", exc_info=True)
                break
            n.forwarded_at = datetime.now(UTC)
            sent += 1
        await db.commit()
    return sent


async def run_forever() -> None:
    while True:
        await asyncio.sleep(SWEEP_EVERY_SEC)
        try:
            await resend_outbox()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("outbox sweep failed")
