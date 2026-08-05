"""Emit in-app alerts from Beget / Reg.ru live snapshots."""

from __future__ import annotations

from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Counterparty
from app.services import notifications as notif_svc

BEGET_BALANCE_FLOOR = 500.0
REGRU_BALANCE_FLOOR = 500.0
QUOTA_WARN_RATIO = 0.9
DISK_WARN_RATIO = 0.9


async def _counterparty_url(db: AsyncSession, name: str) -> tuple[str | None, str | None]:
    row = (
        await db.execute(
            select(Counterparty).where(
                Counterparty.deleted_at.is_(None),
                Counterparty.name == name,
            )
        )
    ).scalar_one_or_none()
    if not row:
        return None, None
    return row.id, f"/kb/counterparties/{row.id}"


async def emit_from_beget(db: AsyncSession, payload: dict[str, Any]) -> int:
    created = 0
    today = date.today().isoformat()
    cp_id, cp_url = await _counterparty_url(db, "Beget")
    account = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    balance = account.get("balance")
    rate = account.get("rate_month")
    try:
        balance_f = float(balance) if balance is not None else None
    except (TypeError, ValueError):
        balance_f = None
    try:
        rate_f = float(rate) if rate is not None else None
    except (TypeError, ValueError):
        rate_f = None

    low = False
    if balance_f is not None:
        if rate_f is not None and rate_f > 0 and balance_f < rate_f:
            low = True
        elif balance_f < BEGET_BALANCE_FLOOR:
            low = True
    if low:
        rate_hint = f" (тариф ≈ {rate_f:.0f} ₽/мес)" if rate_f else ""
        rows = await notif_svc.create_for_admins(
            db,
            title="Beget: низкий баланс",
            body=f"Баланс хостинга {balance_f:.2f} ₽{rate_hint}. Пополните, чтобы не остановить услуги.",
            priority="high",
            source="beget",
            tags=["balance", "billing"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"beget:balance:low:{today}",
        )
        created += len(rows)

    quota_mb = account.get("quota_mb")
    quota_limit = account.get("quota_limit_mb")
    try:
        used = float(quota_mb) if quota_mb is not None else None
        limit = float(quota_limit) if quota_limit is not None else None
    except (TypeError, ValueError):
        used, limit = None, None
    if used is not None and limit and limit > 0 and used / limit >= QUOTA_WARN_RATIO:
        pct = round(100 * used / limit)
        rows = await notif_svc.create_for_admins(
            db,
            title="Beget: квота диска",
            body=f"Использовано {pct}% квоты хостинга ({used:.0f} / {limit:.0f} МБ).",
            priority="normal",
            source="beget",
            tags=["quota", "disk"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"beget:quota:high:{today}",
        )
        created += len(rows)

    for item in payload.get("items") or []:
        if not isinstance(item, dict):
            continue
        disk_gb = item.get("disk_gb")
        disk_used = item.get("disk_used_mb")
        vps_id = str(item.get("id") or item.get("name") or "")
        if not vps_id or disk_gb is None or disk_used is None:
            continue
        try:
            limit_mb = float(disk_gb) * 1024
            used_mb = float(disk_used)
        except (TypeError, ValueError):
            continue
        if limit_mb <= 0 or used_mb / limit_mb < DISK_WARN_RATIO:
            continue
        pct = round(100 * used_mb / limit_mb)
        name = str(item.get("name") or vps_id)
        rows = await notif_svc.create_for_admins(
            db,
            title=f"Beget VPS: диск {name}",
            body=f"На VPS «{name}» занято {pct}% диска ({used_mb:.0f} МБ из {disk_gb} ГБ).",
            priority="high",
            source="beget",
            tags=["vps", "disk"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"beget:vps-disk:{vps_id}:{today}",
        )
        created += len(rows)

    return created


async def emit_from_regru(db: AsyncSession, payload: dict[str, Any]) -> int:
    created = 0
    today = date.today().isoformat()
    cp_id, cp_url = await _counterparty_url(db, "Reg.ru")
    account = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    bills = payload.get("bills") if isinstance(payload.get("bills"), dict) else {}

    balance = account.get("balance")
    try:
        balance_f = float(balance) if balance is not None else None
    except (TypeError, ValueError):
        balance_f = None
    if balance_f is not None and balance_f < REGRU_BALANCE_FLOOR:
        rows = await notif_svc.create_for_admins(
            db,
            title="Reg.ru: низкий баланс",
            body=f"Предоплата {balance_f:.2f} ₽. Пополните счёт, чтобы продлевать домены без сбоев.",
            priority="high",
            source="regru",
            tags=["balance", "billing"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"regru:balance:low:{today}",
        )
        created += len(rows)

    unpaid_count = int(bills.get("unpaid_count") or 0)
    unpaid_total = bills.get("unpaid_total") or 0
    if unpaid_count > 0:
        rows = await notif_svc.create_for_admins(
            db,
            title="Reg.ru: неоплаченные счета",
            body=f"Неоплаченных счетов: {unpaid_count} на сумму {unpaid_total} ₽.",
            priority="high",
            source="regru",
            tags=["bills", "billing"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"regru:unpaid:{today}",
        )
        created += len(rows)

    expiring = [
        item
        for item in (payload.get("items") or [])
        if isinstance(item, dict) and item.get("expiring_soon")
    ]
    if expiring:
        lines = []
        for item in sorted(expiring, key=lambda x: x.get("days_left") if x.get("days_left") is not None else 999)[:15]:
            domain = item.get("domain") or "?"
            days = item.get("days_left")
            days_s = f"{days} дн." if days is not None else "?"
            lines.append(f"• {domain} — {days_s}")
        more = f"\n… и ещё {len(expiring) - 15}" if len(expiring) > 15 else ""
        rows = await notif_svc.create_for_admins(
            db,
            title=f"Reg.ru: домены ≤30 дней ({len(expiring)})",
            body="Истекают:\n" + "\n".join(lines) + more,
            priority="normal",
            source="regru",
            tags=["domains", "expiry"],
            channels=["web"],
            entity_namespace="office",
            entity_type="counterparty",
            entity_id=cp_id,
            entity_url=cp_url,
            idempotency_key_prefix=f"regru:domains-expiring:{today}",
        )
        created += len(rows)

    return created


async def emit_from_provider(db: AsyncSession, provider: str, payload: dict[str, Any]) -> int:
    if provider == "beget":
        return await emit_from_beget(db, payload)
    if provider == "regru":
        return await emit_from_regru(db, payload)
    return 0
