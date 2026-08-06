"""Bitrix partner-leads claimer settings + events (Office-backed)."""

from __future__ import annotations

from copy import deepcopy
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import OrgSetting, PartnerLeadEvent, User

SETTING_KEY = "partner_leads"
STATUS_KEY = "partner_leads_status"

DEFAULT_CITIES = [
    # ДВ / Приморье
    "Владивосток",
    "Уссурийск",
    "Находка",
    "Артём",
    "Артем",
    "Арсеньев",
    "Большой Камень",
    "Хабаровск",
    "Комсомольск-на-Амуре",
    "Благовещенск",
    "Южно-Сахалинск",
    "Петропавловск-Камчатский",
    "Якутск",
    "Магадан",
    # Сибирь
    "Новосибирск",
    "Иркутск",
    "Барнаул",
    # Из разговора
    "Москва",
    "Челябинск",
]

DEFAULT_SETTINGS: dict[str, Any] = {
    "enabled": False,
    "dry_run": True,
    "poll_interval_sec": 5,
    "daily_limit": 1,
    "app_url": "https://worldcashbox.bitrix24.ru/marketplace/app/1/",
    "cities": list(DEFAULT_CITIES),
    "bitrix_assignee_id": 9,
    "deal_category_id": 0,
    "notify_user_emails": ["karishavl@bk.ru"],
    "session_alert_emails": ["karishavl@bk.ru", "laumetsdima@mail.ru"],
    "create_deal_if_missing": True,
}


def _merge_defaults(raw: dict[str, Any] | None) -> dict[str, Any]:
    out = deepcopy(DEFAULT_SETTINGS)
    if not raw:
        return out
    for k, v in raw.items():
        if k in out or k in ("notes",):
            out[k] = v
    if not isinstance(out.get("cities"), list):
        out["cities"] = list(DEFAULT_CITIES)
    out["cities"] = [str(c).strip() for c in out["cities"] if str(c).strip()]
    out["poll_interval_sec"] = max(2, min(120, int(out.get("poll_interval_sec") or 5)))
    out["daily_limit"] = max(0, min(20, int(out.get("daily_limit") if out.get("daily_limit") is not None else 1)))
    out["bitrix_assignee_id"] = int(out.get("bitrix_assignee_id") or 9)
    out["deal_category_id"] = int(out.get("deal_category_id") or 0)
    out["enabled"] = bool(out.get("enabled"))
    out["dry_run"] = bool(out.get("dry_run"))
    out["create_deal_if_missing"] = bool(out.get("create_deal_if_missing", True))
    for key in ("notify_user_emails", "session_alert_emails"):
        val = out.get(key) or []
        if not isinstance(val, list):
            val = [val]
        out[key] = [str(e).strip().lower() for e in val if str(e).strip()]
    out["app_url"] = str(out.get("app_url") or DEFAULT_SETTINGS["app_url"]).rstrip("/") + "/"
    return out


async def get_row(db: AsyncSession, org_id: str, key: str) -> OrgSetting | None:
    return (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == key))
    ).scalar_one_or_none()


async def get_settings(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    row = await get_row(db, org_id, SETTING_KEY)
    return _merge_defaults(row.value if row else None)


async def put_settings(
    db: AsyncSession,
    payload: dict[str, Any],
    *,
    org_id: str = "wcb",
    actor_id: str | None = None,
) -> dict[str, Any]:
    merged = _merge_defaults({**(await get_settings(db, org_id)), **payload})
    row = await get_row(db, org_id, SETTING_KEY)
    if not row:
        row = OrgSetting(id=str(uuid4()), org_id=org_id, key=SETTING_KEY, value=merged)
        db.add(row)
    else:
        row.value = merged
    row.updated_by = actor_id
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return merged


async def get_status(db: AsyncSession, org_id: str = "wcb") -> dict[str, Any]:
    row = await get_row(db, org_id, STATUS_KEY)
    base = {
        "ok": False,
        "session_ok": False,
        "enabled": False,
        "dry_run": True,
        "last_poll_at": None,
        "last_claim_at": None,
        "message": "Бот ещё не писал статус",
        "updated_at": None,
    }
    if not row:
        return base
    data = dict(row.value or {})
    base.update(data)
    base["updated_at"] = row.updated_at.isoformat() if row.updated_at else None
    return base


async def put_status(
    db: AsyncSession,
    payload: dict[str, Any],
    *,
    org_id: str = "wcb",
) -> dict[str, Any]:
    allowed = {
        "ok",
        "session_ok",
        "enabled",
        "dry_run",
        "last_poll_at",
        "last_claim_at",
        "message",
        "last_error",
        "claims_today",
    }
    clean = {k: payload[k] for k in allowed if k in payload}
    row = await get_row(db, org_id, STATUS_KEY)
    if not row:
        row = OrgSetting(id=str(uuid4()), org_id=org_id, key=STATUS_KEY, value=clean)
        db.add(row)
    else:
        cur = dict(row.value or {})
        cur.update(clean)
        row.value = cur
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return await get_status(db, org_id)


async def resolve_users_by_emails(db: AsyncSession, emails: list[str], org_id: str = "wcb") -> list[User]:
    if not emails:
        return []
    wanted = {e.lower() for e in emails}
    rows = (
        await db.execute(select(User).where(User.deleted_at.is_(None), User.org_id == org_id))
    ).scalars().all()
    return [u for u in rows if u.email.lower() in wanted]


async def add_event(
    db: AsyncSession,
    *,
    org_id: str = "wcb",
    external_id: str,
    city: str = "",
    title: str = "",
    company: str = "",
    status: str,
    dry_run: bool = False,
    deal_id: str | None = None,
    deal_url: str | None = None,
    detail: dict[str, Any] | None = None,
) -> PartnerLeadEvent:
    row = PartnerLeadEvent(
        id=str(uuid4()),
        org_id=org_id,
        external_id=external_id,
        city=city,
        title=title,
        company=company,
        status=status,
        dry_run=dry_run,
        deal_id=deal_id,
        deal_url=deal_url,
        detail=detail or {},
    )
    db.add(row)
    await db.flush()
    return row


async def list_events(
    db: AsyncSession,
    *,
    org_id: str = "wcb",
    limit: int = 50,
) -> list[PartnerLeadEvent]:
    q = (
        select(PartnerLeadEvent)
        .where(PartnerLeadEvent.org_id == org_id)
        .order_by(PartnerLeadEvent.created_at.desc())
        .limit(min(limit, 200))
    )
    return list((await db.execute(q)).scalars().all())


async def clear_events(db: AsyncSession, *, org_id: str = "wcb") -> int:
    from sqlalchemy import delete

    result = await db.execute(delete(PartnerLeadEvent).where(PartnerLeadEvent.org_id == org_id))
    await db.flush()
    return int(result.rowcount or 0)


def event_to_out(row: PartnerLeadEvent) -> dict[str, Any]:
    return {
        "id": row.id,
        "external_id": row.external_id,
        "city": row.city,
        "title": row.title,
        "company": row.company,
        "status": row.status,
        "dry_run": row.dry_run,
        "deal_id": row.deal_id,
        "deal_url": row.deal_url,
        "detail": row.detail or {},
        "created_at": row.created_at,
    }
