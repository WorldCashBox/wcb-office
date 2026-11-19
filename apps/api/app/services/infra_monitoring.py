"""Server monitoring intake: signed facts from the server -> storage -> subscribers.

The server (wcb-alert deliverer) signs each POST with the shared INFRA_EVENTS_SECRET:
X-Notify-Producer: infra, X-Notify-Timestamp, X-Notify-Signature =
HMAC_SHA256(secret, "{ts}.POST.{path}." + body). Empty secret = intake off (401).
"""

from __future__ import annotations

import hashlib
import hmac
import re
import time
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import and_, delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import InfraEvent, InfraSnapshot, User
from app.roles import ADMIN_EQUIVALENT_USER_ROLES
from app.services.notification_prefs import kind_config
from app.services import notifications

ORG_ID = "wcb"
PRODUCER = "infra"
SIGNATURE_WINDOW_SEC = 300
MAX_EVENT_BODY = 16 * 1024
MAX_REPORT_BODY = 256 * 1024
SNAPSHOT_HISTORY = 200  # per host
EVENT_RETENTION_DAYS = 180
STALE_AFTER = timedelta(minutes=30)
ENTITY_URL = "/infra"

KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._@:-]{0,119}$")
ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:@-]*$")
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
RANK = {"ok": 0, "unknown": 1, "warn": 2, "crit": 3}


def _plain(value: str) -> str:
    """Plain text only: drop control characters (newline and tab stay)."""
    return _CTRL.sub("", value)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


class InfraEventIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    ts: datetime
    host: str = Field(min_length=1, max_length=100)
    level: Literal["info", "warn", "crit", "ok"]
    key: str = Field(min_length=1, max_length=120)
    title: str = Field(max_length=300)
    text: str = Field(default="", max_length=4000)
    host_label: str | None = Field(default=None, max_length=200)  # human server name
    hint: str | None = Field(default=None, max_length=500)  # "what to do"
    # Optional fields wcb-alert may add; accepted, not stored.
    prev_level: str | None = Field(default=None, max_length=10)
    since: str | None = Field(default=None, max_length=40)
    repeat: int | None = Field(default=None, ge=0, le=1_000_000)

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        if not KEY_RE.match(v):
            raise ValueError("bad key")
        return v

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not ID_RE.match(v):
            raise ValueError("bad id")
        return v


class InfraCheckIn(BaseModel):
    key: str = Field(min_length=1, max_length=120)
    check: str = Field(default="", max_length=60)
    mode: str = Field(default="", max_length=10)
    name: str = Field(default="", max_length=200)
    status: Literal["ok", "warn", "crit", "unknown"]
    value: str | int | float | None = None
    title: str = Field(default="", max_length=500)
    ts: datetime | None = None
    group: str | None = Field(default=None, max_length=30)  # sites|services|resources|security|certs|backup|changes
    hint: str | None = Field(default=None, max_length=500)

    @field_validator("value")
    @classmethod
    def _value(cls, v):
        if isinstance(v, str) and len(v) > 200:
            raise ValueError("value too long")
        return v


class InfraReportIn(BaseModel):
    version: int = Field(default=1, ge=1, le=100)
    host: str = Field(min_length=1, max_length=100)
    host_label: str | None = Field(default=None, max_length=200)
    updated: datetime
    runs: dict[str, Any] | None = None
    summary: dict[str, Any] | None = None
    baseline: dict[str, Any] | None = None
    checks: list[InfraCheckIn] = Field(max_length=500)


# --- signature ---------------------------------------------------------------


async def read_signed_body(request: Request, *, max_bytes: int) -> bytes:
    """Verify HMAC headers over the raw body; 401 on any failure (secret empty = off)."""
    secret = settings.infra_events_secret
    timestamp = request.headers.get("X-Notify-Timestamp", "")
    signature = request.headers.get("X-Notify-Signature", "")
    producer = request.headers.get("X-Notify-Producer", "")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > max_bytes:
        raise HTTPException(413, "Body too large")
    raw = await request.body()
    if len(raw) > max_bytes:
        raise HTTPException(413, "Body too large")
    try:
        valid_time = abs(time.time() - int(timestamp)) <= SIGNATURE_WINDOW_SEC
    except ValueError:
        valid_time = False
    expected = hmac.new(
        (secret or "-").encode(),
        f"{timestamp}.POST.{request.url.path}.".encode() + raw,
        hashlib.sha256,
    ).hexdigest()
    ok = hmac.compare_digest(expected, signature)
    if not secret or not valid_time or producer != PRODUCER or not ok:
        raise HTTPException(401, "Invalid infra signature")
    return raw


# --- intake --------------------------------------------------------------------


def notification_for(event: InfraEventIn) -> dict[str, Any]:
    status = {
        "info": "сводка",
        "ok": "снова в порядке",
        "crit": "проблема",
        "warn": "требует внимания",
    }[event.level]
    label = _plain(event.host_label or "").strip()
    if not label:
        title = f"Сервер: {status}"
    elif label.lower().startswith("сервер"):
        title = f"{label}: {status}"
    else:
        title = f"Сервер {label}: {status}"
    body = _plain(event.title).strip()
    hint = _plain(event.hint or "").strip()
    if hint:
        body += "\n" + hint
    return {
        "kind": "infra_digest" if event.level == "info" else "infra_alerts",
        "title": title,
        "body": body,
        "priority": "high" if event.level == "crit" else "normal",
    }


async def store_event(db: AsyncSession, event: InfraEventIn) -> bool:
    """Insert once per event id. False = duplicate (nothing stored, nothing to notify)."""
    row = InfraEvent(
        event_id=event.id,
        host=event.host,
        level=event.level,
        key=event.key,
        title=_plain(event.title),
        text=_plain(event.text),
        host_label=(_plain(event.host_label).strip() or None) if event.host_label else None,
        hint=(_plain(event.hint).strip() or None) if event.hint else None,
        event_ts=_aware(event.ts),
    )
    try:
        async with db.begin_nested():
            db.add(row)
            await db.flush()
    except IntegrityError:
        return False
    return True


async def notify_subscribers(db: AsyncSession, event: InfraEventIn) -> None:
    recipient_id = settings.infra_critical_user_id
    if event.level != "crit" or not recipient_id:
        return
    user = await db.get(User, recipient_id)
    if not user or user.deleted_at or user.org_id != ORG_ID or user.role not in ADMIN_EQUIVALENT_USER_ROLES:
        return
    if await kind_config(db, recipient_id, ORG_ID, "infra_alerts") is None:
        return
    n = notification_for(event)
    await notifications.create(
        db,
        user_id=recipient_id,
        body=n["body"],
        title=n["title"],
        priority=n["priority"],
        source="infra",
        channels=["web"],
        org_id=ORG_ID,
        entity_namespace="office",
        entity_type="infra",
        entity_url=ENTITY_URL,
        idempotency_key=f"infra:{event.id}:{recipient_id}",
        kind="office.infra_alerts",
    )


async def receive_event(request: Request, db: AsyncSession) -> dict[str, Any]:
    raw = await read_signed_body(request, max_bytes=MAX_EVENT_BODY)
    try:
        event = InfraEventIn.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "Invalid infra event") from None
    created = await store_event(db, event)
    if created:
        await notify_subscribers(db, event)
    await db.commit()
    return {"accepted": True, "duplicate": not created}


def worst_status(checks: list[dict[str, Any]]) -> str:
    worst = "ok"
    for c in checks:
        s = c.get("status", "ok")
        if RANK.get(s, 0) > RANK[worst]:
            worst = s
    return worst


async def store_report(db: AsyncSession, report: InfraReportIn) -> InfraSnapshot:
    data = report.model_dump(mode="json")
    for c in data["checks"]:
        c["name"] = _plain(c["name"])
        c["title"] = _plain(c["title"])
        if c.get("hint"):
            c["hint"] = _plain(c["hint"])
    if data.get("host_label"):
        data["host_label"] = _plain(data["host_label"]).strip()
        if c["value"] is not None:
            c["value"] = _plain(str(c["value"]))
    row = InfraSnapshot(
        host=report.host,
        worst=worst_status(data["checks"]),
        reported_at=_aware(report.updated),
        report=data,
    )
    db.add(row)
    await db.flush()
    keep = (
        select(InfraSnapshot.id)
        .where(InfraSnapshot.host == report.host)
        .order_by(InfraSnapshot.received_at.desc(), InfraSnapshot.id)
        .limit(SNAPSHOT_HISTORY)
    )
    await db.execute(
        delete(InfraSnapshot).where(
            InfraSnapshot.host == report.host, InfraSnapshot.id.not_in(keep.scalar_subquery())
        )
    )
    await db.execute(
        delete(InfraEvent).where(
            InfraEvent.event_ts < datetime.now(UTC) - timedelta(days=EVENT_RETENTION_DAYS)
        )
    )
    return row


async def receive_report(request: Request, db: AsyncSession) -> dict[str, Any]:
    raw = await read_signed_body(request, max_bytes=MAX_REPORT_BODY)
    try:
        report = InfraReportIn.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "Invalid infra report") from None
    await store_report(db, report)
    await db.commit()
    return {"accepted": True}


# --- reading ---------------------------------------------------------------------


def host_status(row: InfraSnapshot, *, now: datetime | None = None) -> dict[str, Any]:
    now = now or datetime.now(UTC)
    report = row.report or {}
    checks = report.get("checks") or []
    reported = _aware(row.reported_at)
    return {
        "host": row.host,
        "host_label": report.get("host_label") or None,
        "worst": row.worst,
        "reported_at": reported,
        "received_at": _aware(row.received_at) if row.received_at else None,
        "stale": now - reported > STALE_AFTER,
        "counts": {s: sum(1 for c in checks if c.get("status") == s) for s in RANK},
        "checks": checks,
    }


async def current_status(db: AsyncSession) -> dict[str, Any]:
    latest = (
        select(InfraSnapshot.host, func.max(InfraSnapshot.received_at).label("m"))
        .group_by(InfraSnapshot.host)
        .subquery()
    )
    rows = (
        await db.execute(
            select(InfraSnapshot)
            .join(latest, and_(InfraSnapshot.host == latest.c.host, InfraSnapshot.received_at == latest.c.m))
            .order_by(InfraSnapshot.host)
        )
    ).scalars().all()
    hosts = [host_status(r) for r in rows]
    worst = "ok"
    for h in hosts:
        if RANK[h["worst"]] > RANK[worst]:
            worst = h["worst"]
    return {
        "has_data": bool(hosts),
        "worst": worst if hosts else None,
        "stale": any(h["stale"] for h in hosts) if hosts else False,
        "hosts": hosts,
    }


def _like_prefix(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


async def list_events(
    db: AsyncSession,
    *,
    levels: list[str] | None = None,
    key: str | None = None,
    host: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    conds = []
    if levels:
        conds.append(InfraEvent.level.in_(levels))
    if key:
        conds.append(InfraEvent.key.like(_like_prefix(key), escape="\\"))
    if host:
        conds.append(InfraEvent.host == host)
    if since:
        conds.append(InfraEvent.event_ts >= _aware(since))
    if until:
        conds.append(InfraEvent.event_ts <= _aware(until))
    total = (await db.execute(select(func.count()).select_from(InfraEvent).where(*conds))).scalar_one()
    rows = (
        await db.execute(
            select(InfraEvent)
            .where(*conds)
            .order_by(InfraEvent.event_ts.desc(), InfraEvent.id)
            .limit(limit)
            .offset(offset)
        )
    ).scalars().all()
    return {"total": total, "items": rows}
