"""Проведённая реализация и оплата счёта СБИС → сделка CRM с тем же ИНН.

Фоновый sync истории уже забирает документы сам. Здесь результат пишется
в сделку, без кнопки на карточке.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

log = logging.getLogger("office.saby_deal_sync")

_DRAFT = ("черновик", "удал", "аннулир", "отклон", "ошиб", "редактир")


def _digits(raw: Any) -> str:
    return "".join(ch for ch in str(raw or "") if ch.isdigit())


def _state(item: dict[str, Any]) -> str:
    return str(item.get("state") or "").lower().replace("ё", "е")


def realization_posted(item: dict[str, Any]) -> bool:
    """Черновик и документ без состояния ещё не проведены."""
    if str(item.get("kind") or "") != "realization":
        return False
    if not str(item.get("saby_id") or "").strip():
        return False
    state = _state(item)
    if not state:
        return False
    return not any(word in state for word in _DRAFT)


def _parse_day(raw: Any) -> datetime | None:
    text = str(raw or "").strip()
    for fmt, size in (("%d.%m.%Y", 10), ("%Y-%m-%d", 10)):
        try:
            return datetime.strptime(text[:size], fmt).replace(tzinfo=UTC)
        except ValueError:
            continue
    return None


def _invoice_day(fields: dict[str, Any]) -> datetime | None:
    invoice = fields.get("sabyInvoice")
    if not isinstance(invoice, dict):
        return None
    day = _parse_day(invoice.get("date"))
    if day:
        return day
    at = invoice.get("at")
    if isinstance(at, (int, float)) and at > 0:
        moment = datetime.fromtimestamp(at / 1000, UTC)
        return moment.replace(hour=0, minute=0, second=0, microsecond=0)
    return None


def invoice_is_paid(item: dict[str, Any]) -> bool:
    return "оплач" in _state(item)


def lead_inn(fields: dict[str, Any] | None) -> str:
    if not isinstance(fields, dict):
        return ""
    return _digits(fields.get("inn"))


def _now_ms() -> int:
    return int(datetime.now(UTC).timestamp() * 1000)


def _append_once(rows: list[Any], message: dict[str, Any]) -> list[Any]:
    mid = message.get("id")
    if any(isinstance(row, dict) and row.get("id") == mid for row in rows):
        return rows
    return [*rows, message]


def apply_realization_fields(fields: dict[str, Any], item: dict[str, Any]) -> dict[str, Any] | None:
    if not realization_posted(item):
        return None
    invoice_day = _invoice_day(fields)
    real_day = _parse_day(item.get("date"))
    if invoice_day is None or real_day is None or real_day < invoice_day:
        return None
    sid = str(item.get("saby_id") or "").strip()
    current = fields.get("sabyRealization") if isinstance(fields.get("sabyRealization"), dict) else {}
    if str(current.get("id") or ""):
        return None
    number = str(item.get("number") or "").strip()
    amount = str(item.get("sum") or "").strip()
    note = str(item.get("note") or "").strip()
    title = str(item.get("title") or item.get("reglament") or "").strip()
    text = "СБИС: реализация № " + (number or "—") + " проведена"
    if amount:
        text += " · " + amount + " ₽"
    if title and title not in text:
        text += " · " + title[:120]
    ts = _now_ms()
    out = dict(fields)
    out["sabyRealization"] = {
        "id": sid,
        "number": number,
        "date": str(item.get("date") or "").strip(),
        "sum": amount,
        "state": str(item.get("state") or "").strip(),
        "link": str(item.get("link") or "").strip(),
        "title": title[:300],
        "note": note[:500],
        "at": ts,
    }
    out["messages"] = _append_once(list(fields.get("messages") or []), {"id": "saby-real-" + sid[:48], "from": "system", "text": text, "ts": ts})
    log_rows = list(fields.get("log") or [])
    log_rows.append({"ts": ts, "who": "auto", "text": text})
    out["log"] = log_rows[-120:]
    out["updatedAt"] = ts
    return out


def apply_invoice_payment(fields: dict[str, Any], invoices: list[dict[str, Any]]) -> dict[str, Any] | None:
    current = fields.get("sabyInvoice") if isinstance(fields.get("sabyInvoice"), dict) else None
    if not current or current.get("paid"):
        return None
    wanted_id = str(current.get("id") or current.get("saby_id") or "").strip()
    wanted_no = str(current.get("number") or "").strip()
    match = None
    for item in invoices:
        if not isinstance(item, dict) or not invoice_is_paid(item):
            continue
        if wanted_id and str(item.get("saby_id") or "") == wanted_id:
            match = item
            break
        if wanted_no and str(item.get("number") or "").strip() == wanted_no:
            match = item
            break
    if match is None:
        return None
    ts = _now_ms()
    state = str(match.get("state") or "").strip()
    text = "СБИС: счёт № " + (wanted_no or str(match.get("number") or "—")) + " оплачен"
    if state:
        text += " · " + state
    out = dict(fields)
    paid = dict(current)
    paid["paid"] = True
    paid["state"] = state
    paid["paidAt"] = ts
    out["sabyInvoice"] = paid
    out["messages"] = _append_once(
        list(fields.get("messages") or []),
        {"id": "saby-pay-" + (wanted_id or wanted_no or "invoice")[:48], "from": "system", "text": text, "ts": ts},
    )
    log_rows = list(fields.get("log") or [])
    log_rows.append({"ts": ts, "who": "auto", "text": text})
    out["log"] = log_rows[-120:]
    out["updatedAt"] = ts
    return out


def pick_lead(leads: list[Any], inn: str, realization_id: str) -> Any | None:
    inn_n = _digits(inn)
    if len(inn_n) not in (10, 12):
        return None
    fresh: list[Any] = []
    for lead in leads:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        if lead_inn(fields) != inn_n:
            continue
        current = fields.get("sabyRealization") if isinstance(fields.get("sabyRealization"), dict) else {}
        if str(current.get("id") or "") == realization_id:
            continue
        fresh.append(lead)
    if not fresh:
        return None
    waiting = []
    for lead in fresh:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        invoice = fields.get("sabyInvoice")
        current = fields.get("sabyRealization") if isinstance(fields.get("sabyRealization"), dict) else {}
        if not isinstance(invoice, dict) or str(current.get("id") or ""):
            continue
        waiting.append(lead)
    if not waiting:
        return None
    waiting.sort(key=lambda lead: lead.updated_at or datetime.min.replace(tzinfo=UTC), reverse=True)
    return waiting[0]


async def attach_posted_documents(db: Any, desk_org_id: str, inn: str, merged: dict[str, Any]) -> int:
    from sqlalchemy import select
    from sqlalchemy.orm.attributes import flag_modified

    from app.desk.models import Lead
    items = [row for row in merged.get("items") or [] if isinstance(row, dict)]
    realizations = [row for row in items if realization_posted(row)]
    invoices = [row for row in items if str(row.get("kind") or "") == "invoice"]
    if not realizations and not invoices:
        return 0
    leads = list((await db.execute(select(Lead).where(Lead.org_id == desk_org_id))).scalars().all())
    changed = 0
    for item in realizations:
        sid = str(item.get("saby_id") or "").strip()
        lead = pick_lead(leads, inn, sid)
        if lead is None:
            continue
        patched = apply_realization_fields(lead.fields if isinstance(lead.fields, dict) else {}, item)
        if patched is None:
            continue
        lead.fields = patched
        flag_modified(lead, "fields")
        changed += 1
    for lead in leads:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        if lead_inn(fields) != _digits(inn):
            continue
        patched = apply_invoice_payment(fields, invoices)
        if patched is None:
            continue
        lead.fields = patched
        flag_modified(lead, "fields")
        changed += 1
    if changed:
        log.info("saby deal sync inn=%s updated=%s", _digits(inn), changed)
    return changed
