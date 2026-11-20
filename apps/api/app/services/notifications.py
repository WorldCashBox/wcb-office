"""Office in-app notifications — create, list, mark read, channel dispatch."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from collections.abc import Callable
from typing import Any
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Notification, NotificationDelivery, User
from app.roles import ADMIN_EQUIVALENT_USER_ROLES
from app.services import notify_client
from app.services.channels import ChannelRouter, render_message
from app.services.notification_prefs import kind_config


log = logging.getLogger("office.notifications")


async def get_by_idempotency(db: AsyncSession, key: str) -> Notification | None:
    result = await db.execute(select(Notification).where(Notification.idempotency_key == key))
    return result.scalar_one_or_none()


async def create(
    db: AsyncSession,
    *,
    user_id: str,
    body: str,
    title: str | None = None,
    priority: str = "normal",
    source: str | None = None,
    tags: list[str] | None = None,
    channels: list[str] | None = None,
    org_id: str = "wcb",
    entity_namespace: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    entity_url: str | None = None,
    idempotency_key: str | None = None,
    kind: str | None = None,
    task_title: str | None = None,
) -> tuple[Notification, bool]:
    """Create notification + dispatch channels.

    Returns (notification, created). If idempotency_key exists, returns existing and False.
    """
    if idempotency_key:
        existing = await get_by_idempotency(db, idempotency_key)
        if existing:
            return existing, False

    channel_list = list(channels) if channels else ["web"]
    if "web" not in channel_list:
        channel_list = ["web", *channel_list]

    # Notify owns the inbox and every channel; a local row is written only as an outbox
    # when Notify cannot be reached right now (re-sent by notify_outbox).
    own = settings.notify_inbox and notify_client.configured()
    if own:
        recipient = await db.get(User, user_id)
        if recipient is not None:
            key = idempotency_key or str(uuid4())
            try:
                sent = await notify_client.send_event(
                    {
                        "org_id": org_id,
                        "recipients": [recipient.email],
                        "kind": kind or f"office.{source or 'system'}",
                        "title": title,
                        "body": body,
                        "priority": priority if priority in ("low", "normal", "high") else "normal",
                        "entity_url": entity_url,
                        **({"data": {"task_title": task_title}} if task_title else {}),
                        "idempotency_key": key,
                    }
                )
                row = Notification(
                    id=sent["id"],
                    org_id=org_id,
                    user_id=user_id,
                    title=title,
                    body=body,
                    priority=priority,
                    source=source,
                    tags=list(tags or []),
                    channels=channel_list,
                    entity_namespace=entity_namespace,
                    entity_type=entity_type,
                    entity_id=entity_id,
                    entity_url=entity_url,
                    idempotency_key=idempotency_key,
                    created_at=datetime.now(UTC),
                )  # transient: not added to the session
                return row, bool(sent["created"])
            except Exception:  # noqa: BLE001 — keep the alert: fall through to the local outbox
                log.warning("notify unavailable, keeping %s in the outbox", kind or source, exc_info=True)
                idempotency_key = idempotency_key or key

    row = Notification(
        id=str(uuid4()),
        org_id=org_id,
        user_id=user_id,
        title=title,
        body=body,
        priority=priority,
        source=source,
        tags=list(tags or []),
        channels=channel_list,
        entity_namespace=entity_namespace,
        entity_type=entity_type,
        entity_id=entity_id,
        entity_url=entity_url,
        idempotency_key=idempotency_key,
    )
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        if idempotency_key:
            existing = await get_by_idempotency(db, idempotency_key)
            if existing:
                return existing, False
        raise

    text = render_message(
        title=title,
        body=body,
        priority=priority,
        source=source,
        tags=tags or [],
    )
    results = ChannelRouter().dispatch(
        channels=channel_list,
        text=text,
        notification_id=row.id,
        priority=priority,
    )
    for result in results:
        db.add(
            NotificationDelivery(
                id=str(uuid4()),
                notification_id=row.id,
                channel=result.channel,
                status=result.status,
                external_id=result.external_id,
                error=result.error,
            )
        )
    await db.flush()
    recipient = await db.get(User, user_id)
    if recipient is not None and not settings.notify_inbox:
        # Transition mode: Office still owns the inbox, Notify gets a best-effort copy.
        notify_client.forward_event(
            **({"data": {"task_title": task_title}} if task_title else {}),
            org_id=org_id,
            email=recipient.email,
            kind=kind or f"office.{source or 'system'}",
            body=body,
            title=title,
            priority=priority,
            entity_url=entity_url,
            idempotency_key=idempotency_key or row.id,
        )
    return row, True


async def create_for_admins(
    db: AsyncSession,
    *,
    body: str,
    title: str | None = None,
    priority: str = "normal",
    source: str | None = None,
    tags: list[str] | None = None,
    channels: list[str] | None = None,
    org_id: str = "wcb",
    entity_namespace: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    entity_url: str | None = None,
    idempotency_key_prefix: str | None = None,
    kind: str | None = None,
    build: Callable[[dict[str, Any]], dict[str, Any] | None] | None = None,
) -> list[Notification]:
    """Fan-out one alert to all active admin/integrator users (one row per user).

    With `kind`, each admin's own settings apply: a disabled kind skips them, and
    `build(cfg)` may return per-user overrides (title/body/priority) or None to skip.
    """
    admins = (
        await db.execute(
            select(User).where(
                User.deleted_at.is_(None),
                User.role.in_(tuple(ADMIN_EQUIVALENT_USER_ROLES)),
                User.org_id == org_id,
            )
        )
    ).scalars().all()
    created: list[Notification] = []
    for admin in admins:
        key = f"{idempotency_key_prefix}:{admin.id}" if idempotency_key_prefix else None
        fields = {"body": body, "title": title, "priority": priority}
        if kind:
            cfg = await kind_config(db, admin.id, org_id, kind)
            if cfg is None:
                continue
            if build:
                override = build(cfg)
                if override is None:
                    continue
                fields.update(override)
        row, was_created = await create(
            db,
            user_id=admin.id,
            body=fields["body"],
            title=fields["title"],
            priority=fields["priority"],
            source=source,
            tags=tags,
            channels=channels,
            org_id=org_id,
            entity_namespace=entity_namespace,
            entity_type=entity_type,
            entity_id=entity_id,
            entity_url=entity_url,
            idempotency_key=key,
            kind=f"office.{kind}" if kind else None,
        )
        if was_created:
            created.append(row)
    return created


async def list_for_user(
    db: AsyncSession,
    user_id: str,
    org_id: str,
    *,
    limit: int = 30,
    unread_only: bool = False,
) -> list[Notification]:
    q = select(Notification).where(
        Notification.user_id == user_id, Notification.org_id == org_id
    )
    if unread_only:
        q = q.where(Notification.read_at.is_(None))
    q = q.order_by(Notification.created_at.desc()).limit(min(limit, 100))
    return list((await db.execute(q)).scalars().all())


async def unread_count(db: AsyncSession, user_id: str, org_id: str) -> int:
    result = await db.execute(
        select(func.count())
        .select_from(Notification)
        .where(
            Notification.user_id == user_id,
            Notification.org_id == org_id,
            Notification.read_at.is_(None),
        )
    )
    return int(result.scalar_one() or 0)


async def mark_read(
    db: AsyncSession, user_id: str, org_id: str, notification_id: str
) -> Notification | None:
    row = await db.get(Notification, notification_id)
    if not row or row.user_id != user_id or row.org_id != org_id:
        return None
    if row.read_at is None:
        row.read_at = datetime.now(UTC)
        await db.flush()
    return row


async def mark_all_read(db: AsyncSession, user_id: str, org_id: str) -> int:
    rows = (
        await db.execute(
            select(Notification).where(
                Notification.user_id == user_id,
                Notification.org_id == org_id,
                Notification.read_at.is_(None),
            )
        )
    ).scalars().all()
    now = datetime.now(UTC)
    for row in rows:
        row.read_at = now
    await db.flush()
    return len(rows)


def to_out(row: Notification) -> dict[str, Any]:
    return {
        "id": row.id,
        "title": row.title,
        "body": row.body,
        "priority": row.priority,
        "source": row.source,
        "tags": row.tags or [],
        "channels": row.channels or ["web"],
        "entity_namespace": row.entity_namespace,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "entity_url": row.entity_url,
        "created_at": row.created_at,
        "read_at": row.read_at,
        "unread": row.read_at is None,
    }
