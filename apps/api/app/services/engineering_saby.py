"""СБИС реализация → инженерная задача в пуле (идемпотентно по saby_id)."""

from __future__ import annotations

import logging
import re
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import CrmRecord, Organization as DeskOrg
from app.models import Client, EngineeringFns, EngineeringJob
from app.services.engineering_desk import checklist_from_texts, match_checklist

log = logging.getLogger("office.engineering.saby")

_SABY_BUCKET = "saby_hist"
_CARD_PREFIX = "saby-"


def parse_sum(raw: Any) -> float:
    if raw is None:
        return 0.0
    text = str(raw).strip().replace("\xa0", " ").replace(" ", "").replace(",", ".")
    text = re.sub(r"[^\d.\-]", "", text)
    if not text or text in {".", "-", "-."}:
        return 0.0
    try:
        return max(0.0, float(text))
    except ValueError:
        return 0.0


def _is_realization_label(value: str) -> bool:
    low = value.lower().replace("ё", "е").strip()
    if not low:
        return True
    if low in {"реализация", "реализация сбис"}:
        return True
    return low.startswith("реализация") and len(low) <= 24


def scrub_saby_job_title(title: str, *, client_name: str = "") -> str:
    """Убрать служебное «Реализация» из темы задачи — в UI это просто заявка."""
    parts = [part.strip() for part in str(title or "").split("·")]
    kept: list[str] = []
    for part in parts:
        if not part or _is_realization_label(part):
            continue
        if part not in kept:
            kept.append(part)
    name = (client_name or "").strip()
    if name and name not in kept:
        kept.insert(0, name)
    if not kept:
        return (name or "Задача инженерии")[:300]
    return " · ".join(kept)[:300]


def infer_kind_from_item(item: dict[str, Any]) -> str:
    """По тексту реализации угадать вид работ; иначе ремонт."""
    hay = " ".join(
        [
            str(item.get("note") or ""),
            str(item.get("title") or ""),
            str(item.get("reglament") or ""),
            str(item.get("kind_label") or ""),
            str(item.get("type") or ""),
        ]
    ).lower().replace("ё", "е")
    if "перерегистр" in hay:
        return "reregistration"
    if "регистрац" in hay:
        return "registration"
    if "диагност" in hay:
        return "diagnostics"
    return "repair"


def realization_title(item: dict[str, Any], *, client_name: str = "") -> str:
    number = str(item.get("number") or "").strip()
    note = str(item.get("note") or "").strip()
    raw_title = str(item.get("title") or "").strip()
    reglament = str(item.get("reglament") or "").strip()
    meaning = ""
    for candidate in (note, raw_title, reglament):
        if candidate and not _is_realization_label(candidate):
            meaning = candidate
            break
    parts: list[str] = []
    name = (client_name or "").strip()
    if name:
        parts.append(name)
    if meaning and meaning not in parts:
        parts.append(meaning)
    if number:
        parts.append(f"№{number}")
    return scrub_saby_job_title(" · ".join(parts), client_name=name)


def synthetic_card_id(saby_id: str) -> str:
    raw = f"{_CARD_PREFIX}{saby_id}"
    return raw[:64]


def new_realization_ids(prev: dict[str, Any] | None, merged: dict[str, Any]) -> list[dict[str, Any]]:
    known: set[str] = set()
    if isinstance(prev, dict):
        for item in prev.get("items") or []:
            if isinstance(item, dict) and item.get("saby_id") and str(item.get("kind") or "") == "realization":
                known.add(str(item["saby_id"]))
    out: list[dict[str, Any]] = []
    for item in merged.get("items") or []:
        if not isinstance(item, dict):
            continue
        if str(item.get("kind") or "") != "realization":
            continue
        sid = str(item.get("saby_id") or "").strip()
        if not sid or sid in known:
            continue
        out.append(item)
    return out


async def office_slug_for_desk_org(db: AsyncSession, desk_org_id: str) -> str:
    org = await db.get(DeskOrg, desk_org_id)
    return (org.slug if org and org.slug else desk_org_id)[:100]


async def desk_org_id_for_slug(db: AsyncSession, org_slug: str) -> str | None:
    row = (await db.execute(select(DeskOrg).where(DeskOrg.slug == org_slug))).scalar_one_or_none()
    return row.id if row else None


async def find_client(db: AsyncSession, org_slug: str, inn: str) -> Client | None:
    inn_n = re.sub(r"\D", "", inn or "")
    if not inn_n:
        return None
    return (
        await db.execute(
            select(Client).where(
                Client.org_id == org_slug,
                Client.inn == inn_n,
                Client.deleted_at.is_(None),
            )
        )
    ).scalars().first()


async def find_client_id(db: AsyncSession, org_slug: str, inn: str) -> str | None:
    row = await find_client(db, org_slug, inn)
    return row.id if row else None


async def lookup_saby_sum(db: AsyncSession, org_slug: str, inn: str, saby_id: str) -> float | None:
    desk_org_id = await desk_org_id_for_slug(db, org_slug)
    if not desk_org_id:
        return None
    inn_n = re.sub(r"\D", "", inn or "")
    if not inn_n or not saby_id:
        return None
    row = (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == desk_org_id,
                CrmRecord.bucket == _SABY_BUCKET,
                CrmRecord.key == inn_n,
            )
        )
    ).scalar_one_or_none()
    if not row or not isinstance(row.payload, dict):
        return None
    for item in row.payload.get("items") or []:
        if isinstance(item, dict) and str(item.get("saby_id") or "") == saby_id:
            amount = parse_sum(item.get("sum"))
            return amount if amount > 0 else None
    return None


async def ensure_job_from_realization(
    db: AsyncSession,
    *,
    org_slug: str,
    inn: str,
    item: dict[str, Any],
) -> EngineeringJob | None:
    saby_id = str(item.get("saby_id") or "").strip()
    if not saby_id:
        return None
    existing = (
        await db.execute(
            select(EngineeringJob).where(EngineeringJob.org_id == org_slug, EngineeringJob.saby_id == saby_id)
        )
    ).scalar_one_or_none()
    inn_n = re.sub(r"\D", "", str(item.get("counterparty_inn") or inn or ""))
    client = await find_client(db, org_slug, inn_n) if inn_n else None
    client_id = client.id if client else None
    client_name = (client.name if client else "")[:300]
    title = realization_title(item, client_name=client_name)
    if existing:
        if existing.title != title:
            existing.title = title
        if client_name and not (existing.client_name or "").strip():
            existing.client_name = client_name
        if client_id and not existing.client_id:
            existing.client_id = client_id
        existing.saby_title = title
        return existing

    kind = infer_kind_from_item(item)
    amount = parse_sum(item.get("sum"))
    card_id = synthetic_card_id(saby_id)

    # card_id collision with a manual job: keep uniqueness, still store saby_id on a fresh synthetic id.
    card_hit = (
        await db.execute(select(EngineeringJob).where(EngineeringJob.org_id == org_slug, EngineeringJob.card_id == card_id))
    ).scalar_one_or_none()
    if card_hit and card_hit.saby_id != saby_id:
        card_id = f"{_CARD_PREFIX}{uuid4().hex[:16]}"[:64]

    fns = (await db.execute(select(EngineeringFns).where(EngineeringFns.org_id == org_slug))).scalar_one_or_none()
    fns_down = bool(fns and not fns.ok and kind in {"registration", "reregistration"})
    checklist = checklist_from_texts(await match_checklist(db, org_slug, kind, False))

    from datetime import UTC, datetime

    row = EngineeringJob(
        id=str(uuid4()),
        org_id=org_slug,
        card_id=card_id,
        title=title,
        kind=kind,
        client_in_office=False,
        status="waiting" if fns_down else "pool",
        amount=amount,
        checklist=checklist,
        waiting_comment="ФНС не отвечает" if fns_down else "",
        waiting_since=datetime.now(UTC) if fns_down else None,
        saby_id=saby_id,
        saby_inn=inn_n[:12],
        saby_title=title,
        client_id=client_id,
        client_name=client_name,
        delivery_note="",
    )
    db.add(row)
    await db.flush()
    return row


async def spawn_jobs_from_history_diff(
    db: AsyncSession,
    *,
    desk_org_id: str,
    inn: str,
    prev: dict[str, Any] | None,
    merged: dict[str, Any],
) -> int:
    """Создать пул-задачи по новым реализациям. Ошибки одной строки не валят sync."""
    items = new_realization_ids(prev, merged)
    if not items:
        return 0
    org_slug = await office_slug_for_desk_org(db, desk_org_id)
    created = 0
    for item in items:
        try:
            row = await ensure_job_from_realization(db, org_slug=org_slug, inn=inn, item=item)
            if row is not None:
                created += 1
        except Exception as exc:  # noqa: BLE001
            log.warning("ensure job from realization failed %s: %s", item.get("saby_id"), exc)
    return created
