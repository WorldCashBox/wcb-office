"""Re-send notifications that were stored locally because Notify was unreachable."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.database import SessionLocal
from app.models import Notification, NotificationReadOutbox, User
from app.services import notify_client

log = logging.getLogger("office.notify_outbox")

SWEEP_EVERY_SEC = 300
MAX_AGE = timedelta(days=7)
BATCH = 100


async def queue_receipts(db, org_id: str, user_id: str, kind: str, keys: list[str]) -> None:
    """Store failed acknowledgements in the same transaction as the chat receipt."""
    for key in keys:
        identity = (org_id, user_id, key)
        if await db.get(NotificationReadOutbox, identity) is not None:
            continue
        try:
            async with db.begin_nested():
                db.add(NotificationReadOutbox(org_id=org_id, user_id=user_id, key=key, kind=kind))
                await db.flush()
        except IntegrityError:
            pass  # Another request queued the same receipt concurrently.


async def resend_receipts() -> int:
    if not (settings.notify_inbox and notify_client.configured()):
        return 0
    sent = 0
    async with SessionLocal() as db:
        rows = (await db.execute(select(NotificationReadOutbox, User.email)
            .join(User, User.id == NotificationReadOutbox.user_id)
            .order_by(NotificationReadOutbox.created_at).limit(BATCH))).all()
        for row, email in rows:
            tail = "/notifications/read-task-events" if row.kind == "task" else "/notifications/read-messages"
            try:
                await notify_client.request("POST", notify_client.user_path(row.org_id, email, tail),
                                            {"keys": [row.key]})
            except Exception:  # noqa: BLE001 — leave the receipt for the next sweep
                log.warning("receipt resend failed", exc_info=True)
                break
            await db.delete(row)
            sent += 1
        await db.commit()
    return sent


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
            await resend_receipts()
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("outbox sweep failed")
