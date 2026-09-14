"""Finance overview: Beget + Reg.ru snapshots + manual Cursor spend."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import IntegrationSnapshot, OrgSetting
from app.services import beget as beget_svc
from app.services import integration_alerts
from app.services import regru as regru_svc

CURSOR_KEY = "finance.cursor_spend"
FINANCE_PROVIDERS = ("beget", "regru")


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _safe_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


async def get_snapshot(db: AsyncSession, provider: str) -> IntegrationSnapshot | None:
    return (
        await db.execute(select(IntegrationSnapshot).where(IntegrationSnapshot.provider == provider))
    ).scalar_one_or_none()


async def upsert_snapshot(
    db: AsyncSession,
    provider: str,
    *,
    payload: dict[str, Any] | None = None,
    error: str = "",
) -> IntegrationSnapshot:
    row = await get_snapshot(db, provider)
    if not row:
        row = IntegrationSnapshot(provider=provider)
        db.add(row)
    row.fetched_at = datetime.now(UTC)
    row.payload = payload or {}
    row.error = error
    await db.flush()
    return row


def fetch_provider_payload(provider: str) -> dict[str, Any]:
    if provider == "beget":
        return beget_svc.fetch_inventory()
    if provider == "regru":
        return regru_svc.fetch_domains()
    raise ValueError(provider)


def summarize_beget(payload: dict[str, Any] | None, *, fetched_at: datetime | None, error: str) -> dict[str, Any]:
    data = payload or {}
    account = data.get("account") if isinstance(data.get("account"), dict) else {}
    items_raw = data.get("items") if isinstance(data.get("items"), list) else []

    balance = _num(account.get("balance"))
    rate_month = _num(account.get("rate_month")) or 0.0
    servers: list[dict[str, Any]] = []
    vps_sum = 0.0
    for row in items_raw:
        if not isinstance(row, dict):
            continue
        price = _num(row.get("price_month"))
        if price is not None:
            vps_sum += price
        servers.append(
            {
                "id": str(row.get("id") or ""),
                "name": str(row.get("name") or row.get("id") or "—"),
                "status": str(row.get("status") or ""),
                "ip": str(row.get("ip") or ""),
                "price_month": price,
                "configuration": str(row.get("configuration") or ""),
            }
        )

    monthly = rate_month + vps_sum
    runway_days: float | None = None
    if balance is not None and monthly > 0:
        runway_days = round((balance / monthly) * 30, 1)

    return {
        "provider": "beget",
        "fetched_at": fetched_at.isoformat() if fetched_at else None,
        "error": error or "",
        "balance": balance,
        "plan": str(account.get("plan") or ""),
        "rate_month": rate_month if rate_month else _num(account.get("rate_month")),
        "vps_month": round(vps_sum, 2),
        "monthly_total": round(monthly, 2),
        "runway_days": runway_days,
        "servers": servers,
        "count": len(servers),
        "partial_errors": data.get("partial_errors") or [],
    }


def summarize_regru(payload: dict[str, Any] | None, *, fetched_at: datetime | None, error: str) -> dict[str, Any]:
    data = payload or {}
    account = data.get("account") if isinstance(data.get("account"), dict) else {}
    bills = data.get("bills") if isinstance(data.get("bills"), dict) else {}
    items_raw = data.get("items") if isinstance(data.get("items"), list) else []

    domains: list[dict[str, Any]] = []
    for row in items_raw:
        if not isinstance(row, dict):
            continue
        domains.append(
            {
                "domain": str(row.get("domain") or ""),
                "state": str(row.get("state") or ""),
                "expiration_date": str(row.get("expiration_date") or ""),
                "days_left": _safe_int(row.get("days_left")),
                "expiring_soon": bool(row.get("expiring_soon")),
                "service_id": row.get("service_id"),
            }
        )
    domains.sort(
        key=lambda d: (
            d["days_left"] is None,
            d["days_left"] if d["days_left"] is not None else 10**9,
            d["domain"],
        )
    )

    nearest = next((d for d in domains if d["days_left"] is not None), None)

    return {
        "provider": "regru",
        "fetched_at": fetched_at.isoformat() if fetched_at else None,
        "error": error or "",
        "balance": _num(account.get("balance")),
        "currency": str(account.get("currency") or "RUR"),
        "unpaid_count": _safe_int(bills.get("unpaid_count")) or 0,
        "unpaid_total": _num(bills.get("unpaid_total")) or 0.0,
        "domains": domains,
        "count": len(domains),
        "nearest_expiry_days": nearest["days_left"] if nearest else None,
        "nearest_expiry_domain": nearest["domain"] if nearest else None,
        "partial_errors": data.get("partial_errors") or [],
    }


async def get_cursor_spend(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    row = (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == CURSOR_KEY))
    ).scalar_one_or_none()
    if not row or not isinstance(row.value, dict):
        return {"month_rub": 0.0, "note": "", "updated_at": None}
    value = row.value
    return {
        "month_rub": _num(value.get("month_rub")) or 0.0,
        "note": str(value.get("note") or ""),
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def put_cursor_spend(
    db: AsyncSession,
    *,
    month_rub: float,
    note: str = "",
    org_id: str = "wcb",
    actor_id: str | None = None,
) -> dict[str, Any]:
    clean = {
        "month_rub": max(0.0, round(float(month_rub), 2)),
        "note": str(note or "").strip()[:500],
    }
    row = (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == CURSOR_KEY))
    ).scalar_one_or_none()
    if not row:
        row = OrgSetting(id=str(uuid4()), org_id=org_id, key=CURSOR_KEY, value=clean)
        db.add(row)
    else:
        row.value = clean
    row.updated_by = actor_id
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return {
        "month_rub": clean["month_rub"],
        "note": clean["note"],
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def build_overview(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    beget_row = await get_snapshot(db, "beget")
    regru_row = await get_snapshot(db, "regru")
    cursor = await get_cursor_spend(db, org_id)

    beget = summarize_beget(
        beget_row.payload if beget_row else None,
        fetched_at=beget_row.fetched_at if beget_row else None,
        error=beget_row.error if beget_row else "",
    )
    regru = summarize_regru(
        regru_row.payload if regru_row else None,
        fetched_at=regru_row.fetched_at if regru_row else None,
        error=regru_row.error if regru_row else "",
    )

    beget_monthly = float(beget.get("monthly_total") or 0)
    cursor_monthly = float(cursor.get("month_rub") or 0)
    monthly_known = round(beget_monthly + cursor_monthly, 2)

    return {
        "beget": beget,
        "regru": regru,
        "cursor": cursor,
        "totals": {
            "monthly_known": monthly_known,
            "beget_month": beget_monthly,
            "cursor_month": cursor_monthly,
            "beget_balance": beget.get("balance"),
            "regru_balance": regru.get("balance"),
            "regru_unpaid_total": regru.get("unpaid_total") or 0,
        },
    }


async def refresh_providers(db: AsyncSession) -> dict[str, Any]:
    results: dict[str, Any] = {}
    for provider in FINANCE_PROVIDERS:
        try:
            payload = fetch_provider_payload(provider)
            snap = await upsert_snapshot(db, provider, payload=payload, error="")
            await integration_alerts.emit_from_provider(db, provider, payload)
            results[provider] = {
                "ok": True,
                "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
                "error": "",
            }
        except Exception as exc:  # noqa: BLE001 — surface per-provider failure
            snap = await upsert_snapshot(db, provider, payload={}, error=str(exc)[:1000])
            results[provider] = {
                "ok": False,
                "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
                "error": str(exc)[:500],
            }
    return results
