from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import DesktopAgentDevice, DesktopAgentPairingCode, utcnow
from app.models import User as OfficeUser
from app.security import create_access_token, create_refresh_token

PAIRING_TTL_MINUTES = 15
ONLINE_AFTER_SECONDS = 90
AGENT_ACCESS_DAYS = 30


def _norm_code(raw: str) -> str:
    return "".join(ch for ch in (raw or "").upper() if ch.isalnum())


def _make_code() -> str:
    letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    part = "".join(secrets.choice(letters) for _ in range(8))
    return f"{part[:4]}-{part[4:]}"


async def start_pairing(db: AsyncSession, *, org_id: str, user_id: str) -> DesktopAgentPairingCode:
    now = utcnow()
    # invalidate stale open codes for this user
    open_rows = (
        await db.execute(
            select(DesktopAgentPairingCode).where(
                DesktopAgentPairingCode.org_id == org_id,
                DesktopAgentPairingCode.user_id == user_id,
                DesktopAgentPairingCode.used_at.is_(None),
                DesktopAgentPairingCode.expires_at > now,
            )
        )
    ).scalars().all()
    for row in open_rows:
        row.expires_at = now

    code = _make_code()
    while (
        await db.execute(select(DesktopAgentPairingCode.id).where(DesktopAgentPairingCode.code == code))
    ).scalar_one_or_none():
        code = _make_code()

    row = DesktopAgentPairingCode(
        org_id=org_id,
        user_id=user_id,
        code=code,
        expires_at=now + timedelta(minutes=PAIRING_TTL_MINUTES),
    )
    db.add(row)
    await db.flush()
    return row


async def complete_pairing(
    db: AsyncSession,
    *,
    code: str,
    machine_id: str,
    label: str = "",
) -> tuple[OfficeUser, DesktopAgentDevice]:
    norm = _norm_code(code)
    if len(norm) < 6:
        raise HTTPException(400, "Неверный код подключения")
    machine_id = (machine_id or "").strip()[:120]
    if not machine_id:
        raise HTTPException(400, "machine_id обязателен")

    candidates = (
        await db.execute(
            select(DesktopAgentPairingCode).where(
                DesktopAgentPairingCode.used_at.is_(None),
                DesktopAgentPairingCode.expires_at > utcnow(),
            )
        )
    ).scalars().all()
    pairing: DesktopAgentPairingCode | None = None
    for row in candidates:
        if _norm_code(row.code) == norm:
            pairing = row
            break
    if not pairing:
        raise HTTPException(400, "Код не найден или истёк. Запросите новый в Office.")

    office_user = await db.get(OfficeUser, pairing.user_id)
    if office_user is None or office_user.deleted_at is not None:
        raise HTTPException(400, "Пользователь недоступен")

    pairing.used_at = utcnow()
    pairing.bound_machine_id = machine_id
    device = await touch_device(
        db,
        org_id=pairing.org_id,
        user_id=pairing.user_id,
        machine_id=machine_id,
        label=label,
    )
    return office_user, device


def issue_agent_tokens(user: OfficeUser) -> tuple[str, str]:
    exp = datetime.now(timezone.utc) + timedelta(days=AGENT_ACCESS_DAYS)
    access = create_access_token(user, expires_at=int(exp.timestamp()))
    refresh = create_refresh_token(user)
    return access, refresh


async def touch_device(
    db: AsyncSession,
    *,
    org_id: str,
    user_id: str,
    machine_id: str,
    label: str = "",
) -> DesktopAgentDevice:
    machine_id = machine_id.strip()[:120]
    label = (label or machine_id).strip()[:255]
    now = utcnow()
    row = (
        await db.execute(
            select(DesktopAgentDevice).where(
                DesktopAgentDevice.org_id == org_id,
                DesktopAgentDevice.user_id == user_id,
                DesktopAgentDevice.machine_id == machine_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        row = DesktopAgentDevice(
            org_id=org_id,
            user_id=user_id,
            machine_id=machine_id,
            label=label,
            last_seen_at=now,
        )
        db.add(row)
    else:
        row.last_seen_at = now
        if label:
            row.label = label
    await db.flush()
    return row


async def list_devices(db: AsyncSession, *, org_id: str, user_id: str) -> list[DesktopAgentDevice]:
    rows = (
        await db.execute(
            select(DesktopAgentDevice)
            .where(DesktopAgentDevice.org_id == org_id, DesktopAgentDevice.user_id == user_id)
            .order_by(DesktopAgentDevice.last_seen_at.desc())
        )
    ).scalars().all()
    return list(rows)


def device_online(last_seen: datetime | None, *, now: datetime | None = None) -> bool:
    if last_seen is None:
        return False
    ref = now or utcnow()
    if last_seen.tzinfo is None:
        last_seen = last_seen.replace(tzinfo=timezone.utc)
    return (ref - last_seen).total_seconds() <= ONLINE_AFTER_SECONDS