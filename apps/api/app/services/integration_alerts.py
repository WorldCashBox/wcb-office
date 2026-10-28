"""Emit in-app alerts from Beget / Reg.ru live snapshots.

Every alert has a `kind`; each admin's own settings (services/notification_prefs)
decide whether they get it and at which threshold.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Counterparty
from app.services import notifications as notif_svc

DAYS_PER_MONTH = 30.0


def _num(value: Any) -> float | None:
    try:
        return float(value) if value is not None else None
    except (TypeError, ValueError):
        return None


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
    where = {
        "source": "beget",
        "channels": ["web"],
        "entity_namespace": "office",
        "entity_type": "counterparty",
        "entity_id": cp_id,
        "entity_url": cp_url,
    }
    account = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    balance_f = _num(account.get("balance"))
    rate_f = _num(account.get("rate_month"))

    # Balance matters only when it runs out soon: days left = balance / daily rate.
    # Without a monthly rate the runway is unknown, so only an empty balance alerts.
    daily = rate_f / DAYS_PER_MONTH if rate_f and rate_f > 0 else None
    days_left = balance_f / daily if balance_f is not None and daily else None

    def beget_balance(cfg: dict[str, Any]) -> dict[str, Any] | None:
        if balance_f is None:
            return None
        if days_left is None:
            if balance_f > 0:
                return None
        elif days_left > cfg["days"]:
            return None
        runway = f" Хватит примерно на {days_left:.0f} дн." if days_left is not None else ""
        rate_hint = f" (тариф ≈ {rate_f:.0f} ₽/мес)" if rate_f else ""
        return {
            "title": "Beget: баланс скоро закончится",
            "body": f"Баланс хостинга {balance_f:.2f} ₽{rate_hint}.{runway} Пополните, чтобы не остановить услуги.",
            "priority": "high" if days_left is None or days_left <= 3 else "normal",
        }

    rows = await notif_svc.create_for_admins(
        db,
        body="",
        tags=["balance", "billing"],
        idempotency_key_prefix=f"beget:balance:low:{today}",
        kind="beget_balance",
        build=beget_balance,
        **where,
    )
    created += len(rows)

    used = _num(account.get("quota_mb"))
    limit = _num(account.get("quota_limit_mb"))
    if used is not None and limit and limit > 0:
        pct = round(100 * used / limit)

        def beget_quota(cfg: dict[str, Any]) -> dict[str, Any] | None:
            if pct < cfg["percent"]:
                return None
            return {"body": f"Использовано {pct}% квоты хостинга ({used:.0f} / {limit:.0f} МБ)."}

        rows = await notif_svc.create_for_admins(
            db,
            title="Beget: квота диска",
            body="",
            tags=["quota", "disk"],
            idempotency_key_prefix=f"beget:quota:high:{today}",
            kind="beget_quota",
            build=beget_quota,
            **where,
        )
        created += len(rows)

    for item in payload.get("items") or []:
        if not isinstance(item, dict):
            continue
        disk_gb = _num(item.get("disk_gb"))
        used_mb = _num(item.get("disk_used_mb"))
        vps_id = str(item.get("id") or item.get("name") or "")
        if not vps_id or disk_gb is None or used_mb is None or disk_gb <= 0:
            continue
        pct = round(100 * used_mb / (disk_gb * 1024))
        name = str(item.get("name") or vps_id)

        def vps_disk(cfg, pct=pct, name=name, used_mb=used_mb, disk_gb=disk_gb):
            if pct < cfg["percent"]:
                return None
            return {
                "body": f"На VPS «{name}» занято {pct}% диска ({used_mb:.0f} МБ из {disk_gb:g} ГБ)."
            }

        rows = await notif_svc.create_for_admins(
            db,
            title=f"Beget VPS: диск {name}",
            body="",
            priority="high",
            tags=["vps", "disk"],
            idempotency_key_prefix=f"beget:vps-disk:{vps_id}:{today}",
            kind="beget_vps_disk",
            build=vps_disk,
            **where,
        )
        created += len(rows)

    return created


async def emit_from_regru(db: AsyncSession, payload: dict[str, Any]) -> int:
    created = 0
    today = date.today().isoformat()
    cp_id, cp_url = await _counterparty_url(db, "Reg.ru")
    where = {
        "source": "regru",
        "channels": ["web"],
        "entity_namespace": "office",
        "entity_type": "counterparty",
        "entity_id": cp_id,
        "entity_url": cp_url,
    }
    account = payload.get("account") if isinstance(payload.get("account"), dict) else {}
    bills = payload.get("bills") if isinstance(payload.get("bills"), dict) else {}

    # Off by default: a low prepaid balance is not urgent, expiring domains are.
    balance_f = _num(account.get("balance"))
    if balance_f is not None:

        def regru_balance(cfg: dict[str, Any]) -> dict[str, Any] | None:
            if balance_f >= cfg["floor"]:
                return None
            return {
                "body": f"Предоплата {balance_f:.2f} ₽. Пополните счёт, чтобы продлевать домены без сбоев."
            }

        rows = await notif_svc.create_for_admins(
            db,
            title="Reg.ru: низкий баланс",
            body="",
            tags=["balance", "billing"],
            idempotency_key_prefix=f"regru:balance:low:{today}",
            kind="regru_balance",
            build=regru_balance,
            **where,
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
            tags=["bills", "billing"],
            idempotency_key_prefix=f"regru:unpaid:{today}",
            kind="regru_bills",
            **where,
        )
        created += len(rows)

    domains = [
        item
        for item in (payload.get("items") or [])
        if isinstance(item, dict) and isinstance(item.get("days_left"), (int, float))
    ]

    def regru_domains(cfg: dict[str, Any]) -> dict[str, Any] | None:
        expiring = sorted(
            (d for d in domains if 0 <= d["days_left"] <= cfg["days"]),
            key=lambda d: d["days_left"],
        )
        if not expiring:
            return None
        lines = [f"• {d.get('domain') or '?'} — {d['days_left']} дн." for d in expiring[:15]]
        more = f"\n… и ещё {len(expiring) - 15}" if len(expiring) > 15 else ""
        return {
            "title": f"Reg.ru: домены ≤{cfg['days']} дней ({len(expiring)})",
            "body": "Истекают:\n" + "\n".join(lines) + more,
            "priority": "high" if expiring[0]["days_left"] <= 7 else "normal",
        }

    rows = await notif_svc.create_for_admins(
        db,
        body="",
        tags=["domains", "expiry"],
        idempotency_key_prefix=f"regru:domains-expiring:{today}",
        kind="regru_domains",
        build=regru_domains,
        **where,
    )
    created += len(rows)

    errors = [str(e) for e in (payload.get("partial_errors") or []) if e]
    if errors:
        rows = await notif_svc.create_for_admins(
            db,
            title="Reg.ru: ошибки при обновлении данных",
            body="\n".join(f"• {e}" for e in errors[:5]),
            priority="high",
            tags=["errors"],
            idempotency_key_prefix=f"regru:errors:{today}",
            kind="regru_errors",
            **where,
        )
        created += len(rows)

    return created


async def emit_from_provider(db: AsyncSession, provider: str, payload: dict[str, Any]) -> int:
    if provider == "beget":
        return await emit_from_beget(db, payload)
    if provider == "regru":
        return await emit_from_regru(db, payload)
    return 0
