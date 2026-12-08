"""СБИС реализация → инженерная задача в пуле (идемпотентно по saby_id)."""

from __future__ import annotations

import logging
import re
from datetime import UTC, date, datetime, timedelta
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
# Первая выгрузка истории клиента не должна заливать в пул все реализации за годы.
_FIRST_SYNC_MAX_AGE_DAYS = 30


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


def parse_doc_datetime(raw: Any) -> datetime | None:
    """Дата документа СБИС → aware UTC datetime (полночь, если только день)."""
    if raw is None:
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=UTC)
    if isinstance(raw, date):
        return datetime(raw.year, raw.month, raw.day, tzinfo=UTC)
    text = str(raw).strip()
    if not text:
        return None
    text = text.replace("Z", "+00:00")
    for candidate in (text, text[:19], text[:10]):
        try:
            dt = datetime.fromisoformat(candidate)
            return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        except ValueError:
            pass
    for fmt in ("%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H:%M", "%d.%m.%Y", "%Y-%m-%d"):
        try:
            dt = datetime.strptime(text[:19], fmt)
            return dt.replace(tzinfo=UTC)
        except ValueError:
            continue
    return None


def new_realization_ids(
    prev: dict[str, Any] | None,
    merged: dict[str, Any],
    *,
    first_sync_max_age_days: int = _FIRST_SYNC_MAX_AGE_DAYS,
) -> list[dict[str, Any]]:
    known: set[str] = set()
    if isinstance(prev, dict):
        for item in prev.get("items") or []:
            if isinstance(item, dict) and item.get("saby_id") and str(item.get("kind") or "") == "realization":
                known.add(str(item["saby_id"]))
    first_sync = not known
    cutoff: date | None = None
    if first_sync and first_sync_max_age_days > 0:
        cutoff = datetime.now(UTC).date() - timedelta(days=first_sync_max_age_days)
    out: list[dict[str, Any]] = []
    for item in merged.get("items") or []:
        if not isinstance(item, dict):
            continue
        if str(item.get("kind") or "") != "realization":
            continue
        sid = str(item.get("saby_id") or "").strip()
        if not sid or sid in known:
            continue
        if cutoff is not None:
            doc_dt = parse_doc_datetime(item.get("date") or item.get("created_at"))
            # Без даты на первой синхронизации не создаём — иначе снова зальём всю историю.
            if doc_dt is None or doc_dt.date() < cutoff:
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


def _crm_row_inn(row: dict[str, Any]) -> str:
    return re.sub(r"\D", "", str(row.get("inn") or row.get("ИНН") or ""))


def _crm_row_name(row: dict[str, Any]) -> str:
    return str(row.get("name") or row.get("Название") or row.get("company") or "").strip()


def _crm_row_address(row: dict[str, Any]) -> str:
    for key in ("shopAddress", "shop_address", "address", "Адрес", "actual_address"):
        value = str(row.get(key) or "").strip()
        if value:
            return value
    return ""


def _crm_row_object(row: dict[str, Any]) -> str:
    for key in ("shopAddress", "shop_address", "folder", "branch", "object"):
        # Отдельное имя точки, если есть; иначе пусто (адрес уйдёт в address).
        if key in {"shopAddress", "shop_address"}:
            continue
        value = str(row.get(key) or "").strip()
        if value:
            return value
    return ""


async def load_crm_clients_by_inn(db: AsyncSession, org_slug: str) -> dict[str, dict[str, Any]]:
    """Карта ИНН → клиент из CRM bulk (основная клиентская база desk)."""
    desk_org_id = await desk_org_id_for_slug(db, org_slug)
    if not desk_org_id:
        return {}
    from app.desk.routers.crm import load_bulk_list

    rows = await load_bulk_list(db, desk_org_id, "clients")
    out: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        inn_n = _crm_row_inn(row)
        if not inn_n or inn_n in out:
            continue
        out[inn_n] = row
    return out


async def resolve_client_profile(
    db: AsyncSession,
    org_slug: str,
    inn: str,
    *,
    item: dict[str, Any] | None = None,
    crm_by_inn: dict[str, dict[str, Any]] | None = None,
) -> dict[str, str]:
    """Имя/адрес/объект клиента: office clients → CRM bulk → поля реализации СБИС."""
    inn_n = re.sub(r"\D", "", inn or "")
    item = item or {}
    name = ""
    address = ""
    object_name = ""
    client_id = ""

    office = await find_client(db, org_slug, inn_n) if inn_n else None
    if office:
        client_id = office.id
        name = (office.name or "").strip()
        custom = office.custom if isinstance(office.custom, dict) else {}
        address = str(
            custom.get("shop_address")
            or custom.get("shopAddress")
            or custom.get("address")
            or custom.get("Адрес")
            or ""
        ).strip()
        object_name = str(custom.get("object") or custom.get("folder") or "").strip()

    crm_row = None
    if inn_n:
        if crm_by_inn is not None:
            crm_row = crm_by_inn.get(inn_n)
        else:
            crm_map = await load_crm_clients_by_inn(db, org_slug)
            crm_row = crm_map.get(inn_n)
    if isinstance(crm_row, dict):
        if not name:
            name = _crm_row_name(crm_row)
        if not address:
            address = _crm_row_address(crm_row)
        if not object_name:
            object_name = _crm_row_object(crm_row)

    if not name:
        name = str(item.get("counterparty_name") or item.get("client_name") or "").strip()

    return {
        "client_id": client_id,
        "client_name": name[:300],
        "address": address[:500],
        "object_name": object_name[:300],
    }


def apply_client_profile(job: EngineeringJob, profile: dict[str, str], *, item: dict[str, Any] | None = None) -> bool:
    """Заполнить пустые поля клиента на заявке. True если что-то изменили."""
    changed = False
    name = (profile.get("client_name") or "").strip()
    address = (profile.get("address") or "").strip()
    object_name = (profile.get("object_name") or "").strip()
    client_id = (profile.get("client_id") or "").strip() or None

    if name and not (job.client_name or "").strip():
        job.client_name = name[:300]
        changed = True
    if address and not (job.address or "").strip():
        job.address = address[:500]
        changed = True
    if object_name and not (job.object_name or "").strip():
        job.object_name = object_name[:300]
        changed = True
    if client_id and not job.client_id:
        job.client_id = client_id
        changed = True

    # Тема вида «№2840» без клиента — подставить имя в заголовок.
    if name:
        current = (job.title or "").strip()
        if item is not None:
            rebuilt = realization_title(item, client_name=name)
            if rebuilt and rebuilt != current:
                job.title = rebuilt
                job.saby_title = rebuilt
                changed = True
        elif current and name not in current and re.fullmatch(r"№?\s*\d+", current):
            job.title = f"{name} · {current}"[:300]
            if job.saby_id:
                job.saby_title = job.title
            changed = True
        elif current and name not in current and current.startswith("№"):
            job.title = scrub_saby_job_title(current, client_name=name)
            if job.saby_id:
                job.saby_title = job.title
            changed = True
    return changed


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
    profile = await resolve_client_profile(db, org_slug, inn_n, item=item)
    client_name = profile.get("client_name") or ""
    title = realization_title(item, client_name=client_name)
    if existing:
        apply_client_profile(existing, profile, item=item)
        if existing.title != title and client_name:
            existing.title = title
            existing.saby_title = title
        elif existing.title != title and not (existing.client_name or "").strip():
            existing.title = title
            existing.saby_title = title
        else:
            existing.saby_title = existing.saby_title or title
        if inn_n and not (existing.saby_inn or "").strip():
            existing.saby_inn = inn_n[:12]
        source_at = parse_doc_datetime(item.get("date") or item.get("created_at"))
        if source_at and existing.source_at is None:
            existing.source_at = source_at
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

    source_at = parse_doc_datetime(item.get("date") or item.get("created_at"))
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
        client_id=profile.get("client_id") or None,
        client_name=client_name,
        address=profile.get("address") or "",
        object_name=profile.get("object_name") or "",
        source_at=source_at,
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


async def backfill_jobs_client_fields(db: AsyncSession, org_slug: str, jobs: list[EngineeringJob]) -> int:
    """Подтянуть пустые клиент/адрес у уже созданных заявок из CRM bulk."""
    need = [row for row in jobs if not (row.client_name or "").strip() and (row.saby_inn or "").strip()]
    if not need:
        return 0
    crm_by_inn = await load_crm_clients_by_inn(db, org_slug)
    changed = 0
    for row in need:
        inn_n = re.sub(r"\D", "", row.saby_inn or "")
        profile = await resolve_client_profile(db, org_slug, inn_n, crm_by_inn=crm_by_inn)
        if apply_client_profile(row, profile):
            changed += 1
    return changed
