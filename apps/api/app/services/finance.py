"""Finance overview: Beget + Reg.ru snapshots + manual Cursor spend."""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import FinanceCursorPayment, FinanceDayLog, IntegrationSnapshot, OrgSetting
from app.services import beget as beget_svc
from app.services import integration_alerts
from app.services import regru as regru_svc

CURSOR_KEY = "finance.cursor_spend"  # legacy single month_rub
CURSOR_PLAN_KEY = "finance.cursor_plan"
FINANCE_PROVIDERS = ("beget", "regru")


def _parse_date(value: Any) -> date | None:
    if value is None or value == "":
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    text = str(value).strip()[:10]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _payment_to_dict(row: FinanceCursorPayment) -> dict[str, Any]:
    days = None
    if row.period_from and row.period_to:
        days = (row.period_to - row.period_from).days + 1
    return {
        "id": row.id,
        "paid_at": row.paid_at.isoformat(),
        "amount_rub": row.amount_rub,
        "period_from": row.period_from.isoformat() if row.period_from else None,
        "period_to": row.period_to.isoformat() if row.period_to else None,
        "period_days": days,
        "note": row.note or "",
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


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
    cloud_raw = data.get("cloud_services") if isinstance(data.get("cloud_services"), list) else []

    balance = _num(account.get("balance"))
    # Beget classic user_rate_month is the FULL account burn (hosting+VPS+IP+cloud), not hosting alone.
    account_rate = _num(account.get("rate_month"))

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

    cloud_services: list[dict[str, Any]] = []
    cloud_sum = 0.0
    for row in cloud_raw:
        if not isinstance(row, dict):
            continue
        price = _num(row.get("price_month"))
        if price is None and isinstance(row.get("raw"), dict):
            price = _num(row["raw"].get("price_month"))
        if price is not None:
            cloud_sum += price
        cloud_services.append(
            {
                "id": str(row.get("id") or ""),
                "name": str(row.get("name") or "—"),
                "status": str(row.get("status") or ""),
                "type": str(row.get("type") or ""),
                "price_month": price,
            }
        )

    parts_sum = round(vps_sum + cloud_sum, 2)
    if account_rate is not None and account_rate > 0:
        monthly = round(account_rate, 2)
        # Remainder ≈ shared hosting + dedicated IPs (not priced separately in VPS list).
        other_month = round(max(0.0, monthly - parts_sum), 2)
    else:
        other_month = None
        monthly = parts_sum

    runway_days: float | None = None
    if balance is not None and monthly > 0:
        runway_days = round((balance / monthly) * 30, 1)

    return {
        "provider": "beget",
        "fetched_at": fetched_at.isoformat() if fetched_at else None,
        "error": error or "",
        "balance": balance,
        "plan": str(account.get("plan") or ""),
        "rate_month": account_rate,
        "hosting_month": other_month,
        "vps_month": round(vps_sum, 2),
        "cloud_month": round(cloud_sum, 2),
        "monthly_total": monthly,
        "runway_days": runway_days,
        "servers": servers,
        "cloud_services": cloud_services,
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


async def get_cursor_plan(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    """Optional monthly plan orientir. Migrates legacy finance.cursor_spend if present."""
    plan_row = (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == CURSOR_PLAN_KEY))
    ).scalar_one_or_none()
    if plan_row and isinstance(plan_row.value, dict):
        value = plan_row.value
        return {
            "plan_month_rub": _num(value.get("plan_month_rub")) or 0.0,
            "note": str(value.get("note") or ""),
            "updated_at": plan_row.updated_at.isoformat() if plan_row.updated_at else None,
        }

    legacy = (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == CURSOR_KEY))
    ).scalar_one_or_none()
    if legacy and isinstance(legacy.value, dict):
        return {
            "plan_month_rub": _num(legacy.value.get("month_rub")) or 0.0,
            "note": str(legacy.value.get("note") or ""),
            "updated_at": legacy.updated_at.isoformat() if legacy.updated_at else None,
        }
    return {"plan_month_rub": 0.0, "note": "", "updated_at": None}


async def put_cursor_plan(
    db: AsyncSession,
    *,
    plan_month_rub: float,
    note: str = "",
    org_id: str = "wcb",
    actor_id: str | None = None,
) -> dict[str, Any]:
    clean = {
        "plan_month_rub": max(0.0, round(float(plan_month_rub), 2)),
        "note": str(note or "").strip()[:500],
    }
    row = (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == CURSOR_PLAN_KEY))
    ).scalar_one_or_none()
    if not row:
        row = OrgSetting(id=str(uuid4()), org_id=org_id, key=CURSOR_PLAN_KEY, value=clean)
        db.add(row)
    else:
        row.value = clean
    row.updated_by = actor_id
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return {
        "plan_month_rub": clean["plan_month_rub"],
        "note": clean["note"],
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def list_cursor_payments(db: AsyncSession, org_id: str = "wcb", *, limit: int = 100) -> list[FinanceCursorPayment]:
    return list(
        (
            await db.execute(
                select(FinanceCursorPayment)
                .where(FinanceCursorPayment.org_id == org_id)
                .order_by(FinanceCursorPayment.paid_at.desc(), FinanceCursorPayment.created_at.desc())
                .limit(max(1, min(limit, 500)))
            )
        )
        .scalars()
        .all()
    )


async def cursor_fact_for_month(db: AsyncSession, org_id: str, month_key: str) -> float:
    """Sum payment amounts whose paid_at falls in YYYY-MM."""
    try:
        year_s, month_s = month_key.split("-", 1)
        year, month = int(year_s), int(month_s)
        start = date(year, month, 1)
        if month == 12:
            end = date(year + 1, 1, 1)
        else:
            end = date(year, month + 1, 1)
    except (ValueError, TypeError):
        return 0.0
    rows = (
        await db.execute(
            select(FinanceCursorPayment).where(
                FinanceCursorPayment.org_id == org_id,
                FinanceCursorPayment.paid_at >= start,
                FinanceCursorPayment.paid_at < end,
            )
        )
    ).scalars().all()
    return round(sum(float(r.amount_rub or 0) for r in rows), 2)


async def build_cursor_block(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    plan = await get_cursor_plan(db, org_id)
    payments = await list_cursor_payments(db, org_id, limit=100)
    payment_dicts = [_payment_to_dict(p) for p in payments]
    today = datetime.now(UTC).date()
    month_key = today.strftime("%Y-%m")
    fact_month = await cursor_fact_for_month(db, org_id, month_key)

    covered_until: date | None = None
    for p in payments:
        if p.period_to and (covered_until is None or p.period_to > covered_until):
            covered_until = p.period_to

    last = payment_dicts[0] if payment_dicts else None
    plan_rub = float(plan.get("plan_month_rub") or 0)
    # Prefer fact for current month when present; else plan orientir.
    cursor_for_totals = fact_month if fact_month > 0 else plan_rub

    days_left = None
    if covered_until:
        days_left = (covered_until - today).days

    return {
        "plan_month_rub": plan_rub,
        "note": plan.get("note") or "",
        "updated_at": plan.get("updated_at"),
        "fact_month": fact_month,
        "cursor_month": cursor_for_totals,
        "covered_until": covered_until.isoformat() if covered_until else None,
        "days_left": days_left,
        "last_payment": last,
        "payments": payment_dicts,
    }


async def create_cursor_payment(
    db: AsyncSession,
    *,
    org_id: str = "wcb",
    paid_at: date,
    amount_rub: float,
    period_from: date | None = None,
    period_to: date | None = None,
    note: str = "",
    actor_id: str | None = None,
) -> dict[str, Any]:
    if period_from and period_to and period_to < period_from:
        raise ValueError("period_to earlier than period_from")
    row = FinanceCursorPayment(
        id=str(uuid4()),
        org_id=org_id,
        paid_at=paid_at,
        amount_rub=max(0.0, round(float(amount_rub), 2)),
        period_from=period_from,
        period_to=period_to,
        note=str(note or "").strip()[:500],
        created_by=actor_id,
    )
    db.add(row)
    await db.flush()
    return _payment_to_dict(row)


async def update_cursor_payment(
    db: AsyncSession,
    payment_id: str,
    *,
    org_id: str = "wcb",
    paid_at: date | None = None,
    amount_rub: float | None = None,
    period_from: date | None = None,
    period_to: date | None = None,
    note: str | None = None,
    clear_period: bool = False,
) -> dict[str, Any]:
    row = (
        await db.execute(
            select(FinanceCursorPayment).where(
                FinanceCursorPayment.id == payment_id,
                FinanceCursorPayment.org_id == org_id,
            )
        )
    ).scalar_one_or_none()
    if not row:
        raise KeyError(payment_id)
    if paid_at is not None:
        row.paid_at = paid_at
    if amount_rub is not None:
        row.amount_rub = max(0.0, round(float(amount_rub), 2))
    if clear_period:
        row.period_from = None
        row.period_to = None
    else:
        if period_from is not None:
            row.period_from = period_from
        if period_to is not None:
            row.period_to = period_to
    if note is not None:
        row.note = str(note).strip()[:500]
    if row.period_from and row.period_to and row.period_to < row.period_from:
        raise ValueError("period_to earlier than period_from")
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return _payment_to_dict(row)


async def delete_cursor_payment(db: AsyncSession, payment_id: str, *, org_id: str = "wcb") -> bool:
    row = (
        await db.execute(
            select(FinanceCursorPayment).where(
                FinanceCursorPayment.id == payment_id,
                FinanceCursorPayment.org_id == org_id,
            )
        )
    ).scalar_one_or_none()
    if not row:
        return False
    await db.delete(row)
    await db.flush()
    return True


# Back-compat aliases used by older router code paths
async def get_cursor_spend(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    block = await build_cursor_block(db, org_id)
    return {
        "month_rub": block["cursor_month"],
        "plan_month_rub": block["plan_month_rub"],
        "note": block["note"],
        "updated_at": block["updated_at"],
    }


async def put_cursor_spend(
    db: AsyncSession,
    *,
    month_rub: float,
    note: str = "",
    org_id: str = "wcb",
    actor_id: str | None = None,
) -> dict[str, Any]:
    plan = await put_cursor_plan(
        db,
        plan_month_rub=month_rub,
        note=note,
        org_id=org_id,
        actor_id=actor_id,
    )
    return {
        "month_rub": plan["plan_month_rub"],
        "plan_month_rub": plan["plan_month_rub"],
        "note": plan["note"],
        "updated_at": plan["updated_at"],
    }


async def build_overview(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    beget_row = await get_snapshot(db, "beget")
    regru_row = await get_snapshot(db, "regru")
    cursor = await build_cursor_block(db, org_id)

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
    cursor_monthly = float(cursor.get("cursor_month") or 0)
    monthly_known = round(beget_monthly + cursor_monthly, 2)

    return {
        "beget": beget,
        "regru": regru,
        "cursor": cursor,
        "totals": {
            "monthly_known": monthly_known,
            "beget_month": beget_monthly,
            "cursor_month": cursor_monthly,
            "cursor_plan": float(cursor.get("plan_month_rub") or 0),
            "cursor_fact_month": float(cursor.get("fact_month") or 0),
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


def _day_log_to_dict(row: FinanceDayLog) -> dict[str, Any]:
    return {
        "id": row.id,
        "day": row.day.isoformat(),
        "beget_balance": row.beget_balance,
        "beget_month": row.beget_month,
        "regru_balance": row.regru_balance,
        "regru_unpaid": row.regru_unpaid,
        "cursor_month": row.cursor_month,
        "total_month": row.total_month,
        "source": row.source,
        "error": row.error or "",
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


async def record_day_log(
    db: AsyncSession,
    org_id: str = "wcb",
    *,
    source: str = "refresh",
    refresh: bool = False,
    day: date | None = None,
) -> dict[str, Any]:
    """Upsert today's finance numbers from live snapshots (+ optional provider refresh)."""
    provider_results: dict[str, Any] | None = None
    if refresh:
        provider_results = await refresh_providers(db)

    overview = await build_overview(db, org_id)
    totals = overview.get("totals") or {}
    beget = overview.get("beget") or {}
    regru = overview.get("regru") or {}

    errors: list[str] = []
    if beget.get("error"):
        errors.append(f"beget: {beget['error']}")
    if regru.get("error"):
        errors.append(f"regru: {regru['error']}")
    if provider_results:
        for name, meta in provider_results.items():
            if isinstance(meta, dict) and not meta.get("ok") and meta.get("error"):
                errors.append(f"{name}: {meta['error']}")

    target_day = day or datetime.now(UTC).date()
    row = (
        await db.execute(
            select(FinanceDayLog).where(FinanceDayLog.org_id == org_id, FinanceDayLog.day == target_day)
        )
    ).scalar_one_or_none()
    if not row:
        row = FinanceDayLog(id=str(uuid4()), org_id=org_id, day=target_day)
        db.add(row)

    row.beget_balance = _num(totals.get("beget_balance"))
    row.beget_month = float(totals.get("beget_month") or 0)
    row.regru_balance = _num(totals.get("regru_balance"))
    row.regru_unpaid = float(totals.get("regru_unpaid_total") or 0)
    row.cursor_month = float(totals.get("cursor_month") or 0)
    row.total_month = float(totals.get("monthly_known") or 0)
    row.source = source
    row.error = " · ".join(errors)[:1000]
    row.updated_at = datetime.now(UTC)
    await db.flush()

    out = _day_log_to_dict(row)
    if provider_results is not None:
        out["providers"] = provider_results
    return out


async def list_months(db: AsyncSession, org_id: str = "wcb", *, limit: int = 24) -> list[dict[str, Any]]:
    rows = list(
        (
            await db.execute(
                select(FinanceDayLog)
                .where(FinanceDayLog.org_id == org_id)
                .order_by(FinanceDayLog.day.asc())
            )
        )
        .scalars()
        .all()
    )

    by_month: dict[str, list[FinanceDayLog]] = defaultdict(list)
    for row in rows:
        by_month[row.day.strftime("%Y-%m")].append(row)

    pay_by_month: dict[str, float] = defaultdict(float)
    for p in await list_cursor_payments(db, org_id, limit=500):
        pay_by_month[p.paid_at.strftime("%Y-%m")] += float(p.amount_rub or 0)

    keys = sorted(set(by_month.keys()) | set(pay_by_month.keys()), reverse=True)[
        : max(1, min(limit, 120))
    ]
    months: list[dict[str, Any]] = []
    for key in keys:
        days = by_month.get(key) or []
        last = days[-1] if days else None
        beget_m = float(last.beget_month or 0) if last else 0.0
        cursor_m = round(float(pay_by_month.get(key, 0)), 2)
        months.append(
            {
                "month": key,
                "as_of": last.day.isoformat() if last else f"{key}-01",
                "beget_month": beget_m,
                "cursor_month": cursor_m,
                "total_month": round(beget_m + cursor_m, 2),
                "beget_balance": last.beget_balance if last else None,
                "regru_balance": last.regru_balance if last else None,
                "regru_unpaid": float(last.regru_unpaid or 0) if last else 0.0,
                "days_sampled": len(days),
                "error": (last.error or "") if last else "",
            }
        )
    return months
