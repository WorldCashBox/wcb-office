"""Хранилище WorldCashbox CRM: сделки в общей воронке, ИИ — через платформу."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import datetime, timezone
from io import BytesIO
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import or_, select, text as sql_text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import (
    Agent,
    Conversation,
    CrmClient,
    CrmClientSource,
    CrmRecord,
    Lead,
    Message,
    Organization,
    Pipeline,
    Stage,
)
from app.config import settings as office_settings
from app.desk.services.deal_visibility import may_see_deal, person_match
from app.desk.services.llm import LLMProvider
from app.desk.services.saby_clients import apply_sync, build_sync_plan, parse_saby_xlsx
from app.desk.services.saby_api import SabyApiError, SabyNotConfigured

router = APIRouter(prefix="/desk/crm", tags=["crm"])


def _role_value(auth: AuthContext) -> str:
    role = auth.membership.role
    return role.value if hasattr(role, "value") else str(role)


def _viewer_scope(auth: AuthContext, settings_payload: dict[str, Any] | None) -> tuple[list[str], bool]:
    """Имена текущего пользователя и признак «видит все сделки» (владелец, админ, руководство)."""
    names = [str(auth.user.full_name or "").strip()]
    names = [name for name in names if name]
    sees_all = _role_value(auth) in {"owner", "admin"}
    team = []
    if isinstance(settings_payload, dict) and isinstance(settings_payload.get("team"), list):
        team = settings_payload["team"]
    uid = str(auth.user.id or "")
    for row in team:
        if not isinstance(row, dict):
            continue
        row_name = str(row.get("name") or "").strip()
        same = str(row.get("id") or "") == uid or any(person_match(row_name, name) for name in names)
        if not same:
            continue
        if row_name and row_name not in names:
            names.append(row_name)
        if str(row.get("routing") or "") == "head":
            sees_all = True
    return names, sees_all


async def _reject_foreign_deal(db: AsyncSession, auth: AuthContext, lead: Lead | None) -> None:
    """Чужую взятую сделку нельзя читать, править и писать в её диалог."""
    if lead is None:
        return
    fields = lead.fields if isinstance(lead.fields, dict) else {}
    if not str(fields.get("takenBy") or "").strip():
        return
    settings_payload = await _settings_with_office_team(db, auth.org.id, auth.org.slug)
    names, sees_all = _viewer_scope(auth, settings_payload)
    if may_see_deal(fields, names, sees_all):
        return
    raise HTTPException(403, "Сделка закреплена за другим менеджером")


log = logging.getLogger(__name__)
_catalog_tasks: set[asyncio.Task[Any]] = set()

# CRM routing ← рабочее место из раздела «Люди» / «Роли».
_CRM_ROUTING = frozenset(
    {"sales", "saby", "digital", "dev", "engineer", "support", "techlead", "accounting", "head", "none"}
)
_WS_TO_ROUTING = {
    "administrator": "head",
    "leader": "head",
    "manager": "sales",
    "developer": "dev",
    "engineer": "engineer",
    "marketer": "none",
    "intern": "dev",
}
_WS_TO_GROUP = {
    "administrator": "Центральный офис",
    "leader": "Центральный офис",
    "manager": "Отдел менеджеров",
    "developer": "Отдел разработки",
    "intern": "Отдел разработки",
    "engineer": "Инженерный отдел",
    "marketer": "Отдел маркетинга",
}
_ROUTING_PRIORITY = ("head", "techlead", "accounting", "sales", "saby", "digital", "dev", "engineer", "support", "none")
_DIRECTORY_SKIP_EMAILS = frozenset({"admin@worldcashbox.ru"})


def _routing_rank(key: str) -> int:
    try:
        return _ROUTING_PRIORITY.index(key)
    except ValueError:
        return len(_ROUTING_PRIORITY)


async def _office_team(
    db: AsyncSession,
    org_slug: str,
    saved_team: list[Any] | None,
    team_hidden: list[Any] | None = None,
) -> list[dict[str, Any]]:
    """Состав CRM «Команда» = люди офиса; routing/active/ext — из настроек CRM."""
    from app.models import User as OfficeUser
    from app.routers.workspaces import configuration as workspace_configuration

    rows = (
        await db.execute(
            select(OfficeUser)
            .where(OfficeUser.org_id == org_slug, OfficeUser.deleted_at.is_(None))
            .order_by(OfficeUser.name)
        )
    ).scalars().all()
    try:
        _, config = await workspace_configuration(db, org_slug)
    except Exception:
        log.exception("crm office team: workspace configuration")
        config = None
    role_by_key = {r.key: r for r in (config.roles if config else [])}
    assignments = dict(config.assignments) if config else {}

    hidden_keys = {str(x).strip().lower() for x in (team_hidden or []) if x}
    overlays: dict[str, dict[str, Any]] = {}
    for raw in saved_team or []:
        if not isinstance(raw, dict):
            continue
        uid = str(raw.get("id") or "").strip()
        name_key = str(raw.get("name") or "").strip().lower()
        if raw.get("hidden") is True:
            if uid:
                hidden_keys.add(uid.lower())
            if name_key:
                hidden_keys.add(name_key)
            continue
        if uid:
            overlays[uid] = raw
        if name_key:
            overlays.setdefault(name_key, raw)

    out: list[dict[str, Any]] = []
    for user in rows:
        email = (user.email or "").strip().lower()
        if email in _DIRECTORY_SKIP_EMAILS or email.startswith("bot-") or email.startswith("bot@"):
            continue
        name = (user.name or "").strip()
        if not name:
            continue
        if user.id.lower() in hidden_keys or name.lower() in hidden_keys:
            continue
        ov = overlays.get(user.id) or overlays.get(name.lower()) or {}

        keys = [str(k) for k in (assignments.get(user.id) or []) if k]
        default_routing = "none"
        default_group = "Офис"
        default_role = ""
        for key in keys:
            mapped = _WS_TO_ROUTING.get(key)
            if mapped and _routing_rank(mapped) < _routing_rank(default_routing):
                default_routing = mapped
            if key in _WS_TO_GROUP:
                default_group = _WS_TO_GROUP[key]
            wr = role_by_key.get(key)
            title = getattr(wr, "title", None) if wr is not None else None
            if title:
                default_role = str(title)

        routing = str(ov.get("routing") if ov.get("routing") is not None else default_routing)
        if routing not in _CRM_ROUTING:
            routing = default_routing
        active = bool(ov["active"]) if "active" in ov else True
        ext = ov.get("ext")
        if ext is None:
            ext = getattr(user, "phone_ext", None) or ""
        role = str(ov.get("role") or default_role or "").strip() or "сотрудник"
        group = str(ov.get("group") or default_group).strip() or "Офис"
        out.append(
            {
                "id": user.id,
                "name": name,
                "role": role,
                "group": group,
                "ext": str(ext or "").strip(),
                "routing": routing,
                "active": active,
                "phone": str(getattr(user, "phone", "") or "").strip(),
            }
        )
    return out


async def _settings_with_office_team(
    db: AsyncSession, org_id: str, org_slug: str
) -> dict[str, Any]:
    settings_row = await _record(db, org_id, "settings", "main")
    payload = dict(settings_row.payload) if settings_row and isinstance(settings_row.payload, dict) else {}
    saved = payload.get("team") if isinstance(payload.get("team"), list) else []
    hidden = payload.get("teamHidden") if isinstance(payload.get("teamHidden"), list) else []
    try:
        payload["team"] = await _office_team(db, org_slug, saved, hidden)
    except Exception:
        log.exception("crm office team merge")
        if "team" not in payload:
            payload["team"] = []
    if "teamHidden" not in payload:
        payload["teamHidden"] = list(hidden)
    return payload

CRM_TO_DESK = {
    "new": "Новое обращение",
    "qual": "Консультация",
    "solution": "Интерес",
    "proposal": "Заявка на оборудование",
    "invoice": "Передано менеджеру",
    "deploy": "Передано менеджеру",
    "won": "Успешно",
    "ticket": "Консультация",
    "lost": "Отказ",
}
DESK_TO_CRM = {
    "Новое обращение": "new",
    "Консультация": "qual",
    "Интерес": "solution",
    "Заявка на оборудование": "proposal",
    "Передано менеджеру": "invoice",
    "Успешно": "won",
    "Отказ": "lost",
}
CHANNEL_TO_CRM = {
    "whatsapp": "wa",
    "telegram": "tg",
    "max": "max",
    "call": "call",
    "phone": "call",
    "web": "site",
    "widget": "site",
    "email": "site",
    "site": "site",
}
ROLE_TO_CRM = {
    "user": "client",
    "assistant": "ai",
    "operator": "manager",
    "system": "system",
    "tool": "system",
}


def _ms(dt: datetime | None) -> int:
    if dt is None:
        return int(datetime.now(timezone.utc).timestamp() * 1000)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp() * 1000)


async def _pipeline(db: AsyncSession, org_id: str) -> Pipeline:
    pipeline = (
        await db.execute(
            select(Pipeline)
            .where(Pipeline.org_id == org_id, Pipeline.is_default.is_(True))
            .options(selectinload(Pipeline.stages))
        )
    ).scalar_one_or_none()
    if not pipeline:
        pipeline = Pipeline(org_id=org_id, name="Продажи", is_default=True)
        db.add(pipeline)
        await db.flush()
        pipeline.stages = []
    return pipeline


async def _stage_for(db: AsyncSession, pipeline: Pipeline, slug: str) -> Stage:
    name = CRM_TO_DESK.get(slug or "new", "Новое обращение")
    for stage in pipeline.stages:
        if stage.name == name:
            return stage
    stage = Stage(
        pipeline_id=pipeline.id,
        name=name,
        color="#64748b",
        position=len(pipeline.stages),
        is_terminal=name in ("Успешно", "Отказ"),
    )
    db.add(stage)
    await db.flush()
    pipeline.stages.append(stage)
    return stage


def _doc_from_lead(lead: Lead, slug: str) -> dict[str, Any]:
    raw = lead.fields if isinstance(lead.fields, dict) else {}
    doc = dict(raw)
    doc.setdefault("channel", CHANNEL_TO_CRM.get(lead.channel_kind, "site"))
    doc.setdefault("name", lead.contact_name or "")
    doc.setdefault("phone", lead.contact_phone or "")
    doc.setdefault("stage", slug)
    doc.setdefault("messages", [])
    doc.setdefault("tasks", [])
    doc.setdefault("calls", [])
    doc.setdefault("log", [])
    doc.setdefault("createdAt", _ms(lead.created_at))
    doc.setdefault("updatedAt", _ms(lead.updated_at))
    doc.setdefault("autopilot", True)
    doc.setdefault("unread", False)
    doc["stage"] = raw.get("stage") or slug
    return doc


def _book_messenger_thread(doc: dict[str, Any], conv: Conversation) -> None:
    """Чат Баобаба кладём в карман своего канала, чтобы MAX не уехал в Telegram."""
    thread = str(conv.external_thread_id or "")
    crm_ch = CHANNEL_TO_CRM.get(str(conv.channel_kind or ""), "")
    if crm_ch in {"max", "tg", "wa"}:
        book = dict(doc.get("replyHandles") or {}) if isinstance(doc.get("replyHandles"), dict) else {}
        book.setdefault(crm_ch, thread)
        doc["replyHandles"] = book
    current = str(doc.get("handle") or "")
    current_via = str(doc.get("handleVia") or "")
    if not current.startswith("bb:"):
        doc["handle"] = thread
        if crm_ch in {"max", "tg", "wa"} and not current_via:
            doc["handleVia"] = crm_ch
    elif crm_ch and current_via == crm_ch:
        doc["handle"] = thread
    doc["conversationId"] = conv.id


def _remember_outbound_handle(lead: Lead, doc: dict[str, Any]) -> None:
    fields = dict(lead.fields or {})
    changed = False
    handle = str(doc.get("handle") or "")
    if handle.startswith("bb:") and fields.get("handle") != handle:
        fields["handle"] = handle
        changed = True
    if isinstance(doc.get("replyHandles"), dict) and fields.get("replyHandles") != doc.get("replyHandles"):
        fields["replyHandles"] = doc["replyHandles"]
        changed = True
    for key in ("replyVia", "handleVia"):
        value = str(doc.get(key) or "")
        if value and fields.get(key) != value:
            fields[key] = value
            changed = True
    if not changed:
        return
    lead.fields = fields
    flag_modified(lead, "fields")


def _json_safe(value: Any) -> Any:
    """Postgres JSON и строки не принимают \\0 и битые суррогаты — из‑за них падает сохранение любой сделки."""
    if isinstance(value, str):
        return value.replace("\x00", "").encode("utf-8", "replace").decode("utf-8")
    if isinstance(value, float) and (value != value or value in (float("inf"), float("-inf"))):
        return None
    if isinstance(value, dict):
        return {str(_json_safe(key)): _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if value is None or isinstance(value, (int, bool)):
        return value
    return _json_safe(str(value))[:4000]


def _apply_doc(lead: Lead, doc: dict[str, Any], stage: Stage | None) -> None:
    messages = doc.get("messages") if isinstance(doc.get("messages"), list) else []
    preview = ""
    for msg in reversed(messages):
        if isinstance(msg, dict) and msg.get("from") != "system" and msg.get("text"):
            preview = str(msg.get("text"))[:500]
            break
    if stage is not None:
        lead.stage_id = stage.id
    lead.contact_name = str(doc.get("name") or lead.contact_name or "")[:255]
    lead.contact_phone = str(doc.get("phone") or "")[:64]
    lead.contact_email = str(doc.get("email") or lead.contact_email or "")[:255]
    lead.channel_kind = str(doc.get("channel") or lead.channel_kind or "site")[:32]
    lead.last_message_preview = preview
    lead.fields = doc
    flag_modified(lead, "fields")
    conv_id = str(doc.get("conversationId") or "").replace("\x00", "").strip()[:36]
    if conv_id:
        lead.conversation_id = conv_id


async def _record(db: AsyncSession, org_id: str, bucket: str, key: str) -> CrmRecord | None:
    return (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id, CrmRecord.bucket == bucket, CrmRecord.key == key
            )
        )
    ).scalar_one_or_none()


async def _put_record(db: AsyncSession, org_id: str, bucket: str, key: str, payload: Any) -> None:
    row = await _record(db, org_id, bucket, key)
    if row:
        row.payload = payload
        flag_modified(row, "payload")
    else:
        db.add(CrmRecord(org_id=org_id, bucket=bucket, key=key, payload=payload))


_BULK_KEY = re.compile(r"^(clients|catalog|meta)(?:-(\d+))?$")
_BULK_INLINE = 400
_BULK_PAGE = 200


def _wcb_base(auth: AuthContext) -> bool:
    return auth.org.slug == "wcb"


def _parse_bulk_key(key: str) -> tuple[str, int | None]:
    match = _BULK_KEY.fullmatch(key or "")
    if not match:
        raise HTTPException(400, "Неизвестный раздел")
    if match.group(2) is None:
        return match.group(1), None
    index = int(match.group(2))
    if index > 5000:
        raise HTTPException(400, "Слишком много частей")
    return match.group(1), index


def _unwrap_json(value: Any) -> Any:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def assemble_bulk_list(kind: str, by_key: dict[str, Any]) -> list[Any]:
    """Собрать клиентов или каталог из одной записи или из частей clients-0, clients-1, …"""
    head = _unwrap_json(by_key.get(kind))
    if isinstance(head, list):
        return list(head)
    prefix = f"{kind}-"
    indexes = sorted(
        int(key[len(prefix) :])
        for key in by_key
        if key.startswith(prefix) and key[len(prefix) :].isdigit()
    )
    rows: list[Any] = []
    for index in indexes:
        chunk = _unwrap_json(by_key.get(f"{kind}-{index}"))
        if isinstance(chunk, list):
            rows.extend(chunk)
    return rows


def bulk_count(kind: str, by_key: dict[str, Any]) -> int:
    head = _unwrap_json(by_key.get(kind))
    if isinstance(head, list):
        return len(head)
    if isinstance(head, dict) and head.get("chunked"):
        try:
            return max(0, int(head.get("count") or 0))
        except (TypeError, ValueError):
            return 0
    return 0


def locate_bulk_offset(
    lengths: list[tuple[int, int]], index: int, parts: int | None
) -> tuple[int, int] | None:
    """Индекс в склеенном списке → (номер части, позиция внутри неё).

    Пропущенной части соответствует пустой кусок: браузер так же склеивает clients-0, clients-1, …
    Части с номером >= parts в список не входят.
    """
    if index < 0:
        return None
    cursor = 0
    for chunk_index, size in sorted(lengths, key=lambda row: row[0]):
        if parts is not None and chunk_index >= parts:
            continue
        size = max(0, int(size))
        if index < cursor + size:
            return chunk_index, index - cursor
        cursor += size
    return None


def bulk_item_matches(stored: Any, expect_inn: str, expect_name: str) -> bool:
    """Не подменять другую карточку, если список на сервере уже сдвинулся."""
    if not isinstance(stored, dict):
        return False
    inn = re.sub(r"\D", "", str(stored.get("inn") or ""))
    expect_inn = re.sub(r"\D", "", expect_inn or "")
    expect_name = str(expect_name or "").strip()
    if expect_inn:
        return inn == expect_inn
    if expect_name:
        return str(stored.get("name") or "").strip() == expect_name
    return True


def bulk_part(kind: str, by_key: dict[str, Any], index: int, size: int = 40) -> list[Any]:
    chunk = _unwrap_json(by_key.get(f"{kind}-{index}"))
    if isinstance(chunk, list):
        return chunk
    whole = _unwrap_json(by_key.get(kind))
    if isinstance(whole, list):
        start = index * size
        return whole[start : start + size]
    return []


def _as_dict(value: Any) -> dict[str, Any] | None:
    value = _unwrap_json(value)
    return value if isinstance(value, dict) else None


async def _head_info(db: AsyncSession, org_id: str, key: str) -> tuple[str, int, Any] | None:
    """Тип и размер записи. Сам список клиентов в ответ не попадает."""
    row = (
        await db.execute(
            sql_text(
                """
                SELECT
                  CASE
                    WHEN payload IS NULL THEN 'empty'
                    WHEN jsonb_typeof(CAST(payload AS jsonb)) = 'array' THEN 'array'
                    WHEN jsonb_typeof(CAST(payload AS jsonb)) = 'object' THEN 'object'
                    ELSE 'other'
                  END,
                  CASE
                    WHEN jsonb_typeof(CAST(payload AS jsonb)) = 'array' THEN jsonb_array_length(CAST(payload AS jsonb))
                    ELSE 0
                  END,
                  CASE
                    WHEN jsonb_typeof(CAST(payload AS jsonb)) = 'object' THEN CAST(payload AS jsonb)
                    ELSE NULL
                  END
                FROM desk_crm_records
                WHERE org_id = :org_id AND bucket = 'bulk' AND key = :key
                """
            ),
            {"org_id": org_id, "key": key},
        )
    ).first()
    if row is None:
        return None
    kind, count, obj = row
    return str(kind or "empty"), int(count or 0), obj


async def _chunk_parts(db: AsyncSession, org_id: str, kind: str) -> int:
    value = (
        await db.execute(
            sql_text(
                """
                SELECT COALESCE(MAX(CAST((regexp_match(key, :pattern))[1] AS int)), -1) + 1
                FROM desk_crm_records
                WHERE org_id = :org_id AND bucket = 'bulk' AND key ~ :pattern
                """
            ),
            {"org_id": org_id, "pattern": f"^{kind}-([0-9]+)$"},
        )
    ).scalar()
    return max(0, int(value or 0))


async def _slice_list(db: AsyncSession, org_id: str, key: str, start: int, stop: int) -> list[Any]:
    raw = (
        await db.execute(
            sql_text(
                """
                SELECT COALESCE(
                  (
                    SELECT jsonb_agg(elem ORDER BY ord)
                    FROM desk_crm_records AS r,
                         LATERAL jsonb_array_elements(
                           CASE
                             WHEN jsonb_typeof(CAST(r.payload AS jsonb)) = 'array' THEN CAST(r.payload AS jsonb)
                             ELSE CAST('[]' AS jsonb)
                           END
                         ) WITH ORDINALITY AS t(elem, ord)
                    WHERE r.org_id = :org_id AND r.bucket = 'bulk' AND r.key = :key
                      AND ord > :start AND ord <= :stop
                  ),
                  CAST('[]' AS jsonb)
                )
                """
            ),
            {"org_id": org_id, "key": key, "start": start, "stop": stop},
        )
    ).scalar()
    data = _unwrap_json(raw)
    return data if isinstance(data, list) else []


async def _read_part(db: AsyncSession, org_id: str, kind: str, index: int) -> list[Any]:
    row = (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "bulk",
                CrmRecord.key == f"{kind}-{index}",
            )
        )
    ).scalar_one_or_none()
    if row is not None:
        payload = _unwrap_json(row.payload)
        if isinstance(payload, list):
            return payload
    start = index * _BULK_PAGE
    return await _slice_list(db, org_id, kind, start, start + _BULK_PAGE)


async def _bulk_exists(db: AsyncSession, org_id: str, kind: str) -> bool:
    row = (
        await db.execute(
            sql_text(
                """
                SELECT 1
                FROM desk_crm_records
                WHERE org_id = :org_id AND bucket = 'bulk'
                  AND (key = :key OR key LIKE :prefix)
                LIMIT 1
                """
            ),
            {"org_id": org_id, "key": kind, "prefix": f"{kind}-%"},
        )
    ).first()
    return row is not None


async def load_bulk_list(db: AsyncSession, org_id: str, kind: str) -> list[Any]:
    """Вся база одним запросом. Части clients-0, clients-1 собираются здесь, не в браузере."""
    rows = (
        await db.execute(
            select(CrmRecord.key, CrmRecord.payload).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "bulk",
                or_(CrmRecord.key == kind, CrmRecord.key.like(f"{kind}-%")),
            )
        )
    ).all()
    return assemble_bulk_list(kind, {key: payload for key, payload in rows})


async def snapshot_bulk(db: AsyncSession, org_id: str) -> dict[str, Any]:
    out: dict[str, Any] = {"meta": {}, "clients": [], "clientsCount": 0, "catalog": [], "catalogCount": 0}
    for kind in ("clients", "catalog"):
        if await _bulk_exists(db, org_id, kind):
            out[kind + "Count"] = 1
    meta = await _head_info(db, org_id, "meta")
    if meta and meta[0] == "object":
        out["meta"] = _as_dict(meta[2]) or {}
    return out


async def _bulk_map(db: AsyncSession, org_id: str) -> dict[str, Any]:
    rows = (
        await db.execute(select(CrmRecord).where(CrmRecord.org_id == org_id, CrmRecord.bucket == "bulk"))
    ).scalars().all()
    return {row.key: row.payload for row in rows}


async def _drop_extra_chunks(db: AsyncSession, org_id: str, kind: str, keep: int) -> None:
    rows = (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "bulk",
                CrmRecord.key.like(f"{kind}-%"),
            )
        )
    ).scalars().all()
    for row in rows:
        match = _BULK_KEY.fullmatch(row.key)
        if not match or match.group(2) is None:
            continue
        if int(match.group(2)) >= keep:
            await db.delete(row)


async def _persist_catalog_bulk(db: AsyncSession, org_id: str, catalog: list[Any]) -> None:
    chunk_size = _BULK_PAGE
    if not catalog:
        await _put_record(db, org_id, "bulk", "catalog", [])
        await _drop_extra_chunks(db, org_id, "catalog", 0)
        return
    parts = max(1, (len(catalog) + chunk_size - 1) // chunk_size)
    for index in range(parts):
        await _put_record(
            db,
            org_id,
            "bulk",
            f"catalog-{index}",
            catalog[index * chunk_size : (index + 1) * chunk_size],
        )
    await _put_record(
        db,
        org_id,
        "bulk",
        "catalog",
        {"chunked": True, "parts": parts, "count": len(catalog)},
    )
    await _drop_extra_chunks(db, org_id, "catalog", parts)


def _meta_catalog_point_id(meta: dict[str, Any]) -> int | None:
    block = meta.get("catalogSbis")
    if not isinstance(block, dict):
        return None
    try:
        raw = block.get("pointId")
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


async def _run_sbis_catalog_sync(
    db: AsyncSession,
    org_id: str,
    *,
    point_id_override: int | None = None,
) -> dict[str, Any]:
    from app.desk.services.saby_catalog_sync import fetch_catalog_from_sbis, merge_catalog

    meta_row = await _record(db, org_id, "bulk", "meta")
    meta_existing = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    point_pick = point_id_override
    if point_pick is None:
        point_pick = _meta_catalog_point_id(meta_existing)

    incoming, point_meta = await fetch_catalog_from_sbis(point_id_override=point_pick)
    if len(incoming) > 50_000:
        raise HTTPException(413, "Слишком много позиций в каталоге Saby")
    existing = await load_bulk_list(db, org_id, "catalog")
    merged, summary = merge_catalog(existing, incoming)
    summary = {**summary, **point_meta}

    await _persist_catalog_bulk(db, org_id, merged)

    meta = meta_existing
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    point_label = point_meta.get("pointName") or "Saby"
    meta["catalogSbis"] = {
        "at": now_ms,
        "source": "sbis_retail",
        **summary,
    }
    meta["catalog"] = {
        "at": now_ms,
        "file": f"Saby — склад ({point_label})",
        "via": "sbis_sync",
    }
    meta["catalogSbisJob"] = {"running": False, "error": None, "at": now_ms, "summary": summary}
    await _put_record(db, org_id, "bulk", "meta", meta)
    await db.commit()
    return {"ok": True, "summary": summary}


async def _mark_catalog_job(db: AsyncSession, org_id: str, **fields: Any) -> dict[str, Any]:
    meta_row = await _record(db, org_id, "bulk", "meta")
    meta = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    job = dict(meta.get("catalogSbisJob") or {})
    job.update(fields)
    meta["catalogSbisJob"] = job
    await _put_record(db, org_id, "bulk", "meta", meta)
    await db.commit()
    return job


def _catalog_job_view(meta: dict[str, Any]) -> dict[str, Any]:
    job = meta.get("catalogSbisJob") if isinstance(meta.get("catalogSbisJob"), dict) else {}
    running = bool(job.get("running"))
    started = int(job.get("at") or 0)
    age_ms = int(datetime.now(timezone.utc).timestamp() * 1000) - started if started else 0
    if running and age_ms > 15 * 60 * 1000:
        running = False
    return {
        "running": running,
        "error": None if running else job.get("error"),
        "summary": job.get("summary") if isinstance(job.get("summary"), dict) else None,
        "at": started or None,
    }


async def _catalog_sync_background(org_id: str, point_id: int | None) -> None:
    from app.desk.db import SessionLocal

    try:
        async with SessionLocal() as db:
            try:
                await _run_sbis_catalog_sync(db, org_id, point_id_override=point_id)
            except Exception as exc:
                log.exception("catalog sync sbis crashed")
                await db.rollback()
                text = str(exc)
                if "слишком часто" in text or "будет заблокирован" in text:
                    text = (
                        "СБИС ограничил частоту запросов к каталогу на 2 минуты. "
                        "Подождите и нажмите синхронизацию один раз."
                    )
                await _mark_catalog_job(
                    db,
                    org_id,
                    running=False,
                    error=text[:500],
                    at=int(datetime.now(timezone.utc).timestamp() * 1000),
                )
    except Exception:
        log.exception("catalog sync sbis background failed")


@router.get("/snapshot")
async def snapshot(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    pipeline = await _pipeline(db, auth.org.id)
    stage_slug = {s.id: DESK_TO_CRM.get(s.name, "new") for s in pipeline.stages}
    leads = (
        await db.execute(select(Lead).where(Lead.org_id == auth.org.id).order_by(Lead.updated_at.desc()))
    ).scalars().all()
    out: dict[str, Any] = {}
    seen_conversations: set[str] = set()
    foreign_ids = {lead.id for lead in leads if lead.pipeline_id != pipeline.id}
    foreign_convs = {
        lead.conversation_id for lead in leads if lead.pipeline_id != pipeline.id and lead.conversation_id
    }
    for lead in leads:
        if lead.pipeline_id != pipeline.id:
            continue
        slug = stage_slug.get(lead.stage_id, "new")
        out[lead.id] = _doc_from_lead(lead, slug)
        if lead.conversation_id:
            seen_conversations.add(lead.conversation_id)
        seen_conversations.add(lead.id)

    convs = (
        await db.execute(
            select(Conversation)
            .where(Conversation.org_id == auth.org.id)
            .options(selectinload(Conversation.messages))
            .order_by(Conversation.updated_at.desc())
        )
    ).scalars().all()
    lead_by_conv = {
        lead.conversation_id: lead.id
        for lead in leads
        if lead.pipeline_id == pipeline.id and lead.conversation_id and lead.id in out
    }
    for conv in convs:
        conv_msgs = []
        for m in conv.messages or []:
            if not isinstance(m, Message):
                continue
            meta = m.meta if isinstance(m.meta, dict) else {}
            files = [row for row in meta.get("files") or [] if isinstance(row, dict) and row.get("url")]
            who = str(meta.get("who") or "").strip()
            conv_msgs.append(
                {
                    "id": m.id,
                    "from": ROLE_TO_CRM.get(m.role.value if hasattr(m.role, "value") else str(m.role), "system"),
                    "text": m.content or "",
                    "ts": _ms(m.created_at),
                    **({"who": who} if who else {}),
                    "files": [
                        {"kind": str(row.get("kind") or ""), "mime": str(row.get("mime") or ""), "url": str(row.get("url") or "")}
                        for row in files[:6]
                    ],
                }
            )
        target_id = ""
        if conv.lead_id and conv.lead_id in out:
            target_id = conv.lead_id
        elif conv.id in lead_by_conv:
            target_id = lead_by_conv[conv.id]
        elif conv.id in out:
            target_id = conv.id
        if target_id:
            doc = out[target_id]
            have = {item.get("id"): item for item in doc.get("messages") or [] if isinstance(item, dict)}
            from app.desk.services.baobab_sync import manager_echo

            for item in conv_msgs:
                old = have.get(item["id"])
                if old is None:
                    if manager_echo(doc.get("messages") or [], item):
                        continue
                    doc.setdefault("messages", []).append(item)
                    continue
                if item.get("files"):
                    old["files"] = item["files"]
                if item.get("from"):
                    old["from"] = item["from"]
                if item.get("text") and (
                    str(old.get("text") or "").startswith("Вложение:")
                    or str(old.get("text") or "") in {"Фото", "Файл", "Голосовое"}
                ):
                    old["text"] = item["text"]
            doc["messages"] = sorted(
                [row for row in doc.get("messages") or [] if isinstance(row, dict)],
                key=lambda row: row.get("ts") or 0,
            )
            if str(conv.external_thread_id or "").startswith("bb:"):
                _book_messenger_thread(doc, conv)
            continue
        if conv.id in seen_conversations or conv.id in foreign_convs or (conv.lead_id and conv.lead_id in out):
            continue
        if conv.lead_id and conv.lead_id in foreign_ids:
            continue
        out[conv.id] = {
            "channel": CHANNEL_TO_CRM.get(conv.channel_kind, "site"),
            "name": conv.contact_name or "Клиент",
            "phone": conv.contact_phone or "",
            "company": "",
            "stage": "new",
            "createdAt": _ms(conv.created_at),
            "updatedAt": _ms(conv.updated_at),
            "score": 0,
            "aiSummary": "",
            "nextAction": "",
            "autopilot": not conv.agent_paused and not conv.human_takeover,
            "handoff": bool(conv.human_takeover),
            "unread": True,
            "owner": "",
            "messages": conv_msgs,
            "calls": [],
            "tasks": [],
            "log": [],
            "docs": None,
            "lostReason": "",
            "flags": {},
            "draft": "",
            "handle": conv.external_thread_id or "",
            "handleVia": CHANNEL_TO_CRM.get(str(conv.channel_kind or ""), ""),
            "replyVia": CHANNEL_TO_CRM.get(str(conv.channel_kind or ""), ""),
            "replyHandles": (
                {CHANNEL_TO_CRM[str(conv.channel_kind or "")]: conv.external_thread_id}
                if str(conv.external_thread_id or "").startswith("bb:")
                and CHANNEL_TO_CRM.get(str(conv.channel_kind or "")) in {"max", "tg", "wa"}
                else {}
            ),
            "conversationId": conv.id,
            "clientIdx": -1,
        }

    settings_payload = await _settings_with_office_team(db, auth.org.id, auth.org.slug)
    names, sees_all = _viewer_scope(auth, settings_payload)
    if not sees_all:
        out = {key: doc for key, doc in out.items() if may_see_deal(doc, names, False)}
    try:
        from app.desk.services.baobab_groups import group_summaries

        groups = await group_summaries(db, auth.org.id)
        for lead_id, doc in out.items():
            if lead_id in groups:
                doc["baobabGroup"] = groups[lead_id]
    except Exception:
        log.exception("crm group snapshot")
    try:
        bulk = await snapshot_bulk(db, auth.org.id) if _wcb_base(auth) else {
            "meta": {},
            "clients": [],
            "clientsCount": 0,
            "catalog": [],
            "catalogCount": 0,
        }
    except Exception:
        log.exception("crm bulk snapshot")
        bulk = {"meta": {}, "clients": [], "clientsCount": 0, "catalog": [], "catalogCount": 0}
    return {
        "leads": out,
        "settings": settings_payload or None,
        "bulk": bulk,
        "agentsAutoreply": bool((auth.org.settings or {}).get("agents_autoreply")),
        "agentsMessengerWrite": bool((auth.org.settings or {}).get("agents_messenger_write")),
    }


@router.get("/team-roster")
async def team_roster(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Актуальный состав CRM из раздела «Люди» офиса."""
    settings = await _settings_with_office_team(db, auth.org.id, auth.org.slug)
    return {"team": settings.get("team") or []}


def _group_http(exc: Exception) -> HTTPException:
    from app.desk.services.baobab import BaobabError

    if isinstance(exc, BaobabError):
        detail = exc.detail if exc.detail and len(exc.detail) < 220 and not exc.detail.startswith(("{", "<", "HTTP")) else "Баобаб не выполнил действие с группой"
        return HTTPException(exc.status if 400 <= exc.status < 500 else 502, detail)
    return HTTPException(502, "Не удалось выполнить действие с группой")


async def _lead_for_group(db: AsyncSession, auth: AuthContext, lead_id: str) -> Lead:
    if len(lead_id) > 36:
        raise HTTPException(400, "Слишком длинный id сделки")
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    await _reject_foreign_deal(db, auth, lead)
    return lead


def _client_match(clients: list[Any], raw: dict[str, Any]) -> dict[str, Any] | None:
    inn = "".join(ch for ch in str(raw.get("inn") or "") if ch.isdigit())
    name = str(raw.get("name") or "").strip().lower()
    phone = "".join(ch for ch in str(raw.get("phone") or "") if ch.isdigit())[-10:]
    try:
        index = int(raw.get("index"))
    except (TypeError, ValueError):
        index = -1
    if 0 <= index < len(clients) and isinstance(clients[index], dict):
        row = clients[index]
        row_inn = "".join(ch for ch in str(row.get("inn") or "") if ch.isdigit())
        row_name = str(row.get("name") or "").strip().lower()
        if (inn and row_inn == inn) or (name and row_name == name) or not (inn or name):
            return row
    for row in clients:
        if not isinstance(row, dict):
            continue
        row_inn = "".join(ch for ch in str(row.get("inn") or "") if ch.isdigit())
        row_name = str(row.get("name") or "").strip().lower()
        if inn and row_inn == inn:
            return row
        if name and row_name == name and not inn:
            return row
        if phone:
            blob = "".join(ch for ch in str(row.get("phone") or "") if ch.isdigit())
            if phone in blob:
                return row
    return None


@router.get("/leads/{lead_id}/group")
async def read_lead_group(
    lead_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    lead = await _lead_for_group(db, auth, lead_id)
    from app.desk.services.baobab_groups import read_group, summary

    payload = await read_group(db, auth.org, lead.id)
    if not payload:
        return {"group": None, "messages": []}
    return {"group": summary(payload), "messages": payload.get("messages") or []}


@router.post("/leads/{lead_id}/group")
async def create_lead_group(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Создать группу Баобаба: сотрудники из «Людей» и клиенты из базы CRM."""
    lead = await _lead_for_group(db, auth, lead_id)
    from app.desk.services.baobab import BaobabError
    from app.desk.services.baobab_groups import client_phones, create_for_lead, phones_of, summary

    title = str(body.get("title") or "").strip()[:100]
    if not title:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        title = str(fields.get("company") or fields.get("name") or lead.contact_name or "Группа")[:100]
    employee_ids = [str(item).strip() for item in (body.get("employees") or []) if str(item).strip()]
    client_refs = [item for item in (body.get("clients") or []) if isinstance(item, dict)]
    if not employee_ids and not client_refs:
        raise HTTPException(400, "Выберите сотрудников или клиентов")
    settings = await _settings_with_office_team(db, auth.org.id, auth.org.slug)
    team = {str(row.get("id") or ""): row for row in (settings.get("team") or []) if isinstance(row, dict)}
    people: list[dict[str, str]] = []
    for user_id in employee_ids[:50]:
        row = team.get(user_id)
        if not row:
            raise HTTPException(400, "Сотрудник не найден в разделе «Люди»")
        phones = phones_of(row.get("phone"))
        if not phones:
            raise HTTPException(400, f"У сотрудника {row.get('name') or ''} нет телефона в разделе «Люди»")
        people.append({"kind": "employee", "name": str(row.get("name") or ""), "phone": phones[0]})
    clients = await load_bulk_list(db, auth.org.id, "clients") if client_refs else []
    for raw in client_refs[:50]:
        client = _client_match(clients, raw)
        if client is None:
            raise HTTPException(400, "Клиент не найден в базе CRM")
        phones = client_phones(client)
        wanted = phones_of(raw.get("phone"))
        phone = wanted[0] if wanted and wanted[0] in phones else (phones[0] if phones else "")
        if not phone:
            raise HTTPException(400, f"У клиента {client.get('name') or ''} нет телефона")
        people.append({"kind": "client", "name": str(client.get("name") or ""), "phone": phone})
    channel = str(body.get("channel") or "").strip()
    try:
        payload = await create_for_lead(db, auth.org, lead, title=title, channel=channel, people=people)
    except BaobabError as exc:
        raise _group_http(exc) from exc
    except Exception as exc:
        log.exception("baobab group create failed")
        raise _group_http(exc) from exc
    return {"group": summary(payload), "messages": payload.get("messages") or []}


@router.post("/leads/{lead_id}/group/messages")
async def send_lead_group_message(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    lead = await _lead_for_group(db, auth, lead_id)
    from app.desk.services.baobab import BaobabError
    from app.desk.services.baobab_groups import send_group_message, summary

    who = str(getattr(auth.user, "full_name", "") or getattr(auth.user, "name", "") or "")[:80]
    try:
        payload = await send_group_message(db, auth.org, lead.id, str(body.get("text") or ""), who)
    except BaobabError as exc:
        raise _group_http(exc) from exc
    except Exception as exc:
        log.exception("baobab group send failed")
        raise _group_http(exc) from exc
    return {"group": summary(payload), "messages": payload.get("messages") or []}


async def _office_user(auth: AuthContext, db: AsyncSession):
    from app.models import User as OfficeUser

    row = await db.get(OfficeUser, auth.user.id)
    if row is None or row.deleted_at is not None:
        raise HTTPException(401, "Нужна сессия офиса")
    return row


@router.post("/leads/{lead_id}/dev-task")
async def create_lead_dev_task(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Задача в отдел разработки. Менеджер не переключает доску сам — задачу создаёт сервис задач."""
    lead = await _lead_for_group(db, auth, lead_id)
    title = str(body.get("title") or "").strip()[:200]
    description = str(body.get("description") or "").strip()[:18000]
    if len(title) < 3:
        raise HTTPException(400, "Напишите название задачи")
    if len(description) < 8:
        raise HTTPException(400, "Напишите описание или заполните ответы клиента")
    from app.desk.services.crm_lead_files import copy_links, file_links_block, files_of
    from app.services.mcp_crud import TaskRecord
    from app.services.mcp_tools import call_tasks
    from uuid import uuid4

    files = files_of(lead.fields if isinstance(lead.fields, dict) else None)
    extra = file_links_block(lead.id, files)
    if extra:
        description = (description + "\n\n" + extra)[:20000]
    office_user = await _office_user(auth, db)
    task_id = str(uuid4())
    task = await call_tasks(
        db,
        office_user,
        "create",
        {"task_id": task_id, "title": title, "description": description, "department": "development"},
        TaskRecord,
    )
    if files:
        await copy_links(db, files=files, entity_type="task_card", entity_id=task.id)
        await db.commit()
    return {
        "id": task.id,
        "title": task.title,
        "department": task.department,
        "url": f"/tasks?card={task.id}&department=development",
    }


@router.post("/leads/{lead_id}/files")
async def upload_lead_file(
    lead_id: str,
    file: UploadFile = File(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    lead = await _lead_for_group(db, auth, lead_id)
    from uuid import uuid4

    from app.desk.services.crm_lead_files import files_of, remember_file, store_bytes
    from app.models import StoredFile
    from app.services import files_storage as storage

    raw = await file.read()
    if not raw:
        raise HTTPException(400, "Пустой файл")
    if len(raw) > storage.MAX_FILE_BYTES:
        raise HTTPException(400, "Файл слишком большой (макс. 15 МБ)")
    if len(files_of(lead.fields if isinstance(lead.fields, dict) else None)) >= 20:
        raise HTTPException(400, "Слишком много файлов (макс. 20)")
    original, stored_name, digest = store_bytes(file.filename or "file", raw)
    row = StoredFile(
        id=str(uuid4()),
        original_name=original,
        stored_name=stored_name,
        mime_type=((file.content_type or "").strip() or "application/octet-stream")[:255],
        size=len(raw),
        sha256=digest,
        org_id=auth.org.slug,
        uploaded_by=auth.user.id,
    )
    db.add(row)
    item = {"id": row.id, "name": original, "size": len(raw), "mime": row.mime_type}
    try:
        files = remember_file(lead, item)
    except ValueError:
        raise HTTPException(400, "Слишком много файлов (макс. 20)")
    await db.commit()
    return {"file": item, "files": files}


@router.get("/leads/{lead_id}/files/{file_id}")
async def download_lead_file(
    lead_id: str,
    file_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
):
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    from app.desk.services.crm_lead_files import files_of
    from app.models import StoredFile
    from app.services import files_storage as storage
    from urllib.parse import quote

    known = {item["id"] for item in files_of(lead.fields if isinstance(lead.fields, dict) else None)}
    if file_id not in known:
        raise HTTPException(404, "Файл не найден")
    row = await db.get(StoredFile, file_id)
    if row is None or row.deleted_at or row.org_id != auth.org.slug:
        raise HTTPException(404, "Файл не найден")
    try:
        data = storage.read_bytes(row.stored_name)
    except FileNotFoundError:
        raise HTTPException(404, "Файл не найден")
    filename = quote(row.original_name)
    return Response(
        content=data,
        media_type=row.mime_type or "application/octet-stream",
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{filename}", "Cache-Control": "private, no-store"},
    )


@router.delete("/leads/{lead_id}/files/{file_id}")
async def delete_lead_file(
    lead_id: str,
    file_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    lead = await _lead_for_group(db, auth, lead_id)
    from app.desk.services.crm_lead_files import files_of, forget_file

    known = {item["id"] for item in files_of(lead.fields if isinstance(lead.fields, dict) else None)}
    if file_id not in known:
        raise HTTPException(404, "Файл не найден")
    files = forget_file(lead, file_id)
    await db.commit()
    return {"files": files}


@router.post("/leads/{lead_id}/files/handoff")
async def handoff_lead_files(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Те же файлы карточки появляются у задачи инженерного отдела."""
    lead = await _lead_for_group(db, auth, lead_id)
    entity_type = str(body.get("entity_type") or "")
    entity_id = str(body.get("entity_id") or "")
    if entity_type not in {"engineering_job", "task_card"}:
        raise HTTPException(400, "Некуда приложить файлы")
    from app.desk.services.crm_lead_files import copy_links, files_of
    from app.models import EngineeringJob

    if entity_type == "engineering_job":
        job = await db.get(EngineeringJob, entity_id)
        if job is None or job.org_id != auth.org.slug:
            raise HTTPException(404, "Задача не найдена")
    files = files_of(lead.fields if isinstance(lead.fields, dict) else None)
    copied = await copy_links(db, files=files, entity_type=entity_type, entity_id=entity_id)
    await db.commit()
    return {"ok": True, "copied": copied}


@router.post("/ai-corrections")
async def save_ai_correction(
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    from app.desk.services.crm_corrections import remember_correction

    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    remember_correction(
        org,
        kind=str(body.get("kind") or ""),
        original=str(body.get("original") or ""),
        corrected=str(body.get("corrected") or ""),
        lead_id=str(body.get("leadId") or ""),
    )
    await db.commit()
    return {"ok": True}


@router.put("/leads/{lead_id}")
async def save_lead(
    lead_id: str,
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    if len(lead_id) > 36:
        raise HTTPException(400, "Слишком длинный id сделки")
    body = _json_safe(body)
    if not isinstance(body, dict):
        raise HTTPException(400, "Некорректная сделка")
    conv_id = str(body.get("conversationId") or "").strip()
    if conv_id:
        conv = await db.get(Conversation, conv_id[:36])
        if conv is None or conv.org_id != auth.org.id:
            body.pop("conversationId", None)
    pipeline = await _pipeline(db, auth.org.id)
    stage = await _stage_for(db, pipeline, str(body.get("stage") or "new"))
    lead = await db.get(Lead, lead_id)
    if lead and lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    await _reject_foreign_deal(db, auth, lead)
    keep_funnel = bool(lead and lead.pipeline_id and lead.pipeline_id != pipeline.id)
    if not lead:
        lead = Lead(
            id=lead_id,
            org_id=auth.org.id,
            pipeline_id=pipeline.id,
            stage_id=stage.id,
            contact_name="",
            contact_phone="",
            contact_email="",
            channel_kind="site",
            last_message_preview="",
            fields={},
        )
        db.add(lead)
    if not keep_funnel:
        lead.pipeline_id = pipeline.id
    # Сохранение сделки НИКОГДА не пишет в MAX. Иначе при открытии чата /
    # unread / repair снова уходит эхо («Файл», текст менеджера).
    body.pop("_outbound", None)
    body.pop("outbound", None)
    body.pop("baobabGroup", None)
    body.pop("groupMessages", None)
    prev_messages = (lead.fields or {}).get("messages") if isinstance(lead.fields, dict) else None
    prev_count = len(prev_messages) if isinstance(prev_messages, list) else 0
    from app.desk.services.crm_lead_files import merge_saved_files

    merge_saved_files(lead.fields if isinstance(lead.fields, dict) else None, body)
    _apply_doc(lead, body, None if keep_funnel else stage)
    try:
        await db.commit()
    except SQLAlchemyError as exc:
        await db.rollback()
        log.exception("crm save lead failed")
        raise HTTPException(500, "Не удалось сохранить сделку") from exc
    new_messages = (lead.fields or {}).get("messages") if isinstance(lead.fields, dict) else None
    if isinstance(new_messages, list) and len(new_messages) > prev_count:
        added = new_messages[prev_count:]
        if any(
            isinstance(m, dict)
            and m.get("from") == "manager"
            and len(str(m.get("text") or "").strip()) >= 8
            for m in added
        ):
            try:
                from app.desk.services.manager_study import mark_manager_study_dirty

                org = await db.get(Organization, auth.org.id)
                if org is not None:
                    await mark_manager_study_dirty(db, org)
            except Exception:
                log.exception("manager study dirty mark failed")
    return {"ok": True}


class SendOutboundOut(BaseModel):
    ok: bool = True
    handle: str = ""


@router.post("/leads/{lead_id}/send-outbound")
async def send_outbound(
    lead_id: str,
    message_id: str = "",
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> SendOutboundOut:
    """Отправка одного сообщения менеджера. Без message_id ничего не уходит."""
    if len(lead_id) > 36:
        raise HTTPException(400, "Слишком длинный id сделки")
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    await _reject_foreign_deal(db, auth, lead)
    pipeline = await _pipeline(db, auth.org.id)
    slug = "new"
    if lead.stage_id:
        st = await db.get(Stage, lead.stage_id)
        if st and st.name:
            # stage slug живёт в fields; для relay нужен только handle+messages
            pass
    if not str(message_id or "").strip():
        return SendOutboundOut()
    doc = _doc_from_lead(lead, str((lead.fields or {}).get("stage") or slug))
    handle = ""
    try:
        from app.desk.services.baobab import BaobabError
        from app.desk.services.baobab_sync import relay_crm_reply

        handle = await relay_crm_reply(db, auth.org, doc, message_id)
    except BaobabError as exc:
        _remember_outbound_handle(lead, doc)
        await db.commit()
        detail = exc.detail if exc.detail and len(exc.detail) < 180 and not exc.detail.startswith(("{", "<", "HTTP")) else "Не удалось отправить в мессенджер"
        raise HTTPException(exc.status if 400 <= exc.status < 500 else 502, detail) from exc
    except Exception:
        log.exception("baobab outbound send failed")
        _remember_outbound_handle(lead, doc)
        await db.commit()
        raise HTTPException(502, "Не удалось отправить в мессенджер")
    _remember_outbound_handle(lead, doc)
    if isinstance(lead.fields, dict):
        flag_modified(lead, "fields")
    if handle:
        await db.commit()
    messages = doc.get("messages") if isinstance(doc.get("messages"), list) else []
    has_manager = any(
        isinstance(m, dict) and m.get("from") == "manager" and len(str(m.get("text") or "").strip()) >= 8
        for m in messages[-3:]
    )
    if has_manager:
        try:
            from app.desk.services.manager_study import mark_manager_study_dirty

            org = await db.get(Organization, auth.org.id)
            if org is not None:
                await mark_manager_study_dirty(db, org)
        except Exception:
            log.exception("manager study dirty mark after outbound failed")
    return SendOutboundOut(ok=True, handle=str(handle or ""))


class OfferPdfIn(BaseModel):
    kind: str
    items: list[dict[str, Any]] = []


@router.post("/leads/{lead_id}/offer-pdf")
async def offer_pdf(
    lead_id: str,
    body: OfferPdfIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """PDF счёта или КП из подбора. В диалог не кладётся — менеджер сначала смотрит файл."""
    if body.kind not in ("invoice", "proposal"):
        raise HTTPException(400, "Неизвестный документ")
    lead = await db.get(Lead, lead_id)
    if not lead or lead.org_id != auth.org.id:
        raise HTTPException(404, "Сделка не найдена")
    await _reject_foreign_deal(db, auth, lead)
    items = _priced_items({"items": body.items})
    if not items:
        raise HTTPException(400, "В подборе решения нет позиций с ценой")
    fields = lead.fields if isinstance(lead.fields, dict) else {}
    buyer = str(fields.get("company") or lead.contact_name or fields.get("name") or "Покупатель")
    from app.desk.services.invoice_pdf import write_document_pdf

    try:
        doc = write_document_pdf(
            org_id=auth.org.id,
            kind=body.kind,
            buyer_name=buyer,
            buyer_inn=str(fields.get("inn") or ""),
            buyer_address=str(fields.get("city") or ""),
            items=items,
        )
    except Exception:
        log.exception("offer pdf failed")
        raise HTTPException(502, "Не удалось собрать PDF")
    return {
        "url": doc["url"],
        "name": doc["name"],
        "number": doc["number"],
        "date": doc["date"],
        "kind": doc["kind"],
    }


@router.delete("/leads/{lead_id}")
async def remove_lead(
    lead_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    lead = await db.get(Lead, lead_id)
    if lead and lead.org_id == auth.org.id:
        await _reject_foreign_deal(db, auth, lead)
        from app.desk.services.baobab_groups import drop_group

        await drop_group(db, auth.org.id, lead.id)
        await db.delete(lead)
        await db.commit()
    return {"ok": True}


@router.put("/settings")
async def save_settings(
    body: dict[str, Any] = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    await _put_record(db, auth.org.id, "settings", "main", body)
    await db.commit()
    return {"ok": True}


class BulkClientItemIn(BaseModel):
    index: int
    client: dict[str, Any]
    expectInn: str = ""
    expectName: str = ""


async def _chunk_lengths(db: AsyncSession, org_id: str, kind: str) -> list[tuple[int, int]]:
    rows = (
        await db.execute(
            sql_text(
                """
                SELECT CAST((regexp_match(key, :pattern))[1] AS int),
                       jsonb_array_length(CAST(payload AS jsonb))
                FROM desk_crm_records
                WHERE org_id = :org_id AND bucket = 'bulk'
                  AND key ~ :pattern
                  AND jsonb_typeof(CAST(payload AS jsonb)) = 'array'
                """
            ),
            {"org_id": org_id, "pattern": f"^{kind}-([0-9]+)$"},
        )
    ).all()
    return [(int(idx), int(size or 0)) for idx, size in rows]


async def _read_json_at(db: AsyncSession, org_id: str, key: str, offset: int) -> Any:
    raw = (
        await db.execute(
            sql_text(
                """
                SELECT CASE
                  WHEN jsonb_typeof(CAST(payload AS jsonb)) = 'array'
                   AND jsonb_array_length(CAST(payload AS jsonb)) > CAST(:offset AS int)
                  THEN CAST(payload AS jsonb) -> CAST(:offset AS int)
                  ELSE NULL
                END
                FROM desk_crm_records
                WHERE org_id = :org_id AND bucket = 'bulk' AND key = :key
                """
            ),
            {"org_id": org_id, "key": key, "offset": offset},
        )
    ).scalar()
    return _unwrap_json(raw)


async def _write_json_at(db: AsyncSession, org_id: str, key: str, offset: int, item: Any) -> bool:
    row = (
        await db.execute(
            sql_text(
                """
                UPDATE desk_crm_records
                SET payload = CAST(
                      jsonb_set(
                        CAST(payload AS jsonb),
                        ARRAY[CAST(:offset AS text)],
                        CAST(:item AS jsonb),
                        false
                      ) AS json
                    ),
                    updated_at = :updated_at
                WHERE org_id = :org_id AND bucket = 'bulk' AND key = :key
                  AND jsonb_typeof(CAST(payload AS jsonb)) = 'array'
                  AND jsonb_array_length(CAST(payload AS jsonb)) > CAST(:offset AS int)
                RETURNING id
                """
            ),
            {
                "org_id": org_id,
                "key": key,
                "offset": offset,
                "item": json.dumps(item, ensure_ascii=False),
                "updated_at": datetime.now(timezone.utc),
            },
        )
    ).first()
    return row is not None


async def replace_bulk_client(db: AsyncSession, org_id: str, body: BulkClientItemIn) -> None:
    """Записать одну карточку в её часть базы, не перезаписывая всю выгрузку."""
    if body.index < 0 or body.index > 100_000:
        raise HTTPException(400, "Некорректный номер клиента")
    encoded = json.dumps(body.client, ensure_ascii=False)
    if len(encoded) > 2_000_000:
        raise HTTPException(413, "Карточка клиента слишком большая")
    info = await _head_info(db, org_id, "clients")
    key = "clients"
    offset = body.index
    if not info or info[0] != "array":
        parts: int | None = None
        head = _as_dict(info[2]) if info and info[0] == "object" else None
        if isinstance(head, dict) and head.get("chunked"):
            try:
                parts = max(0, int(head.get("parts") or 0))
            except (TypeError, ValueError):
                parts = 0
        slot = locate_bulk_offset(await _chunk_lengths(db, org_id, "clients"), body.index, parts)
        if slot is None:
            raise HTTPException(404, "Клиент не найден в базе")
        key = f"clients-{slot[0]}"
        offset = slot[1]
    elif body.index >= int(info[1] or 0):
        raise HTTPException(404, "Клиент не найден в базе")
    stored = await _read_json_at(db, org_id, key, offset)
    if stored is None:
        raise HTTPException(404, "Клиент не найден в базе")
    if not bulk_item_matches(stored, body.expectInn, body.expectName):
        raise HTTPException(409, "Карточка на сервере уже другая. Закройте окно и откройте клиента снова.")
    if not await _write_json_at(db, org_id, key, offset, body.client):
        raise HTTPException(404, "Клиент не найден в базе")


@router.put("/bulk/clients/item")
async def save_client_item(
    body: BulkClientItemIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Раздел недоступен")
    await replace_bulk_client(db, auth.org.id, body)
    await db.commit()
    return {"ok": True}


@router.get("/bulk/{key}")
async def read_bulk(
    key: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Any:
    kind, index = _parse_bulk_key(key)
    if not _wcb_base(auth) and kind in ("clients", "catalog", "meta"):
        return {} if kind == "meta" else []
    if index is not None:
        return await _read_part(db, auth.org.id, kind, index)
    if kind == "meta":
        info = await _head_info(db, auth.org.id, "meta")
        return _as_dict(info[2]) if info and info[0] == "object" else {}
    return await load_bulk_list(db, auth.org.id, kind)


@router.put("/bulk/{key}")
async def save_bulk(
    key: str,
    body: Any = Body(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    kind, index = _parse_bulk_key(key)
    if not _wcb_base(auth) and kind in ("clients", "catalog", "meta"):
        raise HTTPException(404, "Раздел недоступен")
    if index is not None and not isinstance(body, list):
        raise HTTPException(400, "Часть базы должна быть списком")
    await _put_record(db, auth.org.id, "bulk", key, body)
    if index is None and kind in ("clients", "catalog"):
        if isinstance(body, dict) and body.get("chunked"):
            try:
                keep = int(body.get("parts") or 0)
            except (TypeError, ValueError):
                keep = 0
            await _drop_extra_chunks(db, auth.org.id, kind, max(0, keep))
        elif isinstance(body, list):
            await _drop_extra_chunks(db, auth.org.id, kind, 0)
    await db.commit()
    return {"ok": True}


class ReplaceIn(BaseModel):
    leads: dict[str, Any] = {}
    settings: dict[str, Any] | None = None


@router.post("/replace")
async def replace_all(
    body: ReplaceIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    pipeline = await _pipeline(db, auth.org.id)
    existing = (
        await db.execute(select(Lead).where(Lead.org_id == auth.org.id))
    ).scalars().all()
    keep = set(body.leads)
    for lead in existing:
        if lead.pipeline_id != pipeline.id:
            continue
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        if lead.id not in keep and "stage" in fields and "messages" in fields:
            await db.delete(lead)
    for lead_id, doc in body.leads.items():
        if not isinstance(doc, dict) or len(lead_id) > 36:
            continue
        stage = await _stage_for(db, pipeline, str(doc.get("stage") or "new"))
        lead = await db.get(Lead, lead_id)
        if lead and (lead.org_id != auth.org.id or lead.pipeline_id != pipeline.id):
            continue
        if not lead:
            lead = Lead(
                id=lead_id,
                org_id=auth.org.id,
                pipeline_id=pipeline.id,
                stage_id=stage.id,
                contact_name="",
                contact_phone="",
                contact_email="",
                channel_kind="site",
                last_message_preview="",
                fields={},
            )
            db.add(lead)
            lead.pipeline_id = pipeline.id
        _apply_doc(lead, doc, stage)
    if body.settings is not None:
        await _put_record(db, auth.org.id, "settings", "main", body.settings)
    await db.commit()
    return {"ok": True}


class SabySyncIn(BaseModel):
    clients: list[dict[str, Any]]
    # A partial import skips rows with no stable identity and duplicate matches.
    allow_partial: bool = False


async def _saby_source_snapshots(db: AsyncSession, org_id: str) -> dict[str, dict[str, Any]]:
    rows = (
        await db.execute(select(CrmClientSource).where(CrmClientSource.org_id == org_id))
    ).scalars().all()
    return {
        str(row.source_id): dict(row.accepted_fields or {})
        for row in rows
        if row.source == "saby" and isinstance(row.accepted_fields, dict)
    }


async def _saby_preview(db: AsyncSession, org_id: str, clients: list[dict[str, Any]]) -> dict[str, Any]:
    if len(clients) > 30_000:
        raise HTTPException(413, "В одной синхронизации не может быть больше 30 000 клиентов")
    existing = await load_bulk_list(db, org_id, "clients")
    return build_sync_plan(existing, clients)


async def _saby_apply(db: AsyncSession, auth: AuthContext, body: SabySyncIn) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация Saby доступна только для кабинета WorldCashBox")
    if len(body.clients) > 30_000:
        raise HTTPException(413, "В одной синхронизации не может быть больше 30 000 клиентов")
    existing = await load_bulk_list(db, auth.org.id, "clients")
    plan = build_sync_plan(existing, body.clients)
    if not plan["safeToApply"] and not body.allow_partial:
        raise HTTPException(
            409,
            detail={
                "message": "Выгрузка содержит строки без однозначного идентификатора",
                "plan": plan,
                "hint": "Повторите запрос с allow_partial=true после проверки списка",
            },
        )
    snapshots = await _saby_source_snapshots(db, auth.org.id)
    merged, summary, source_updates = apply_sync(
        existing, body.clients, snapshots, allow_partial=body.allow_partial
    )

    chunk_size = 200
    parts = max(1, (len(merged) + chunk_size - 1) // chunk_size)
    for index in range(parts):
        await _put_record(
            db,
            auth.org.id,
            "bulk",
            f"clients-{index}",
            merged[index * chunk_size : (index + 1) * chunk_size],
        )
    await _put_record(db, auth.org.id, "bulk", "clients", {"chunked": True, "parts": parts, "count": len(merged)})
    await _drop_extra_chunks(db, auth.org.id, "clients", parts)

    meta_row = await _record(db, auth.org.id, "bulk", "meta")
    meta = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    meta["sabySync"] = {
        "at": int(datetime.now(timezone.utc).timestamp() * 1000),
        "incoming": len(body.clients),
        "matched": summary["matched"],
        "new": summary["new"],
        "ambiguous": plan["ambiguous"],
        "unidentified": plan["unidentified"],
        "total": len(merged),
    }
    await _put_record(db, auth.org.id, "bulk", "meta", meta)

    for client_id, source_id, fields in source_updates:
        client = await db.get(CrmClient, client_id)
        if client is None:
            db.add(CrmClient(id=client_id, org_id=auth.org.id, fields=fields))
        elif client.org_id != auth.org.id:
            raise HTTPException(409, "Источник Saby уже связан с другой организацией")
        else:
            client.fields = fields
        source = (
            await db.execute(
                select(CrmClientSource).where(
                    CrmClientSource.org_id == auth.org.id,
                    CrmClientSource.source == "saby",
                    CrmClientSource.source_id == source_id,
                )
            )
        ).scalar_one_or_none()
        if source:
            source.client_id = client_id
            source.accepted_fields = fields
        else:
            db.add(
                CrmClientSource(
                    org_id=auth.org.id,
                    client_id=client_id,
                    source="saby",
                    source_id=source_id,
                    accepted_fields=fields,
                )
            )
    await db.commit()
    return {
        "ok": True,
        "summary": {**summary, "ambiguous": plan["ambiguous"], "unidentified": plan["unidentified"]},
        "plan": plan,
    }


@router.post("/sync/preview")
async def saby_sync_preview(
    body: SabySyncIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация Saby доступна только для кабинета WorldCashBox")
    return await _saby_preview(db, auth.org.id, body.clients)


@router.post("/sync/apply")
async def saby_sync_apply(
    body: SabySyncIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await _saby_apply(db, auth, body)


@router.post("/sync/preview-file")
async def saby_sync_preview_file(
    file: UploadFile = File(...),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация Saby доступна только для кабинета WorldCashBox")
    if file.filename and not file.filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Нужна выгрузка Saby в XLSX")
    payload = await file.read()
    if len(payload) > 50 * 1024 * 1024:
        raise HTTPException(413, "Файл выгрузки слишком большой")
    try:
        clients = parse_saby_xlsx(BytesIO(payload))
    except (ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return await _saby_preview(db, auth.org.id, clients)


@router.post("/sync/apply-file")
async def saby_sync_apply_file(
    file: UploadFile = File(...),
    allow_partial: bool = False,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация Saby доступна только для кабинета WorldCashBox")
    if file.filename and not file.filename.lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(400, "Нужна выгрузка Saby в XLSX")
    payload = await file.read()
    if len(payload) > 50 * 1024 * 1024:
        raise HTTPException(413, "Файл выгрузки слишком большой")
    try:
        clients = parse_saby_xlsx(BytesIO(payload))
    except (ValueError, KeyError) as exc:
        raise HTTPException(400, str(exc)) from exc
    return await _saby_apply(db, auth, SabySyncIn(clients=clients, allow_partial=allow_partial))


class CatalogSyncSbisIn(BaseModel):
    pointId: int | None = None


def _catalog_sync_sbis_http_error(exc: Exception) -> None:
    from app.desk.services.saby_catalog_sync import SabyPointPickError

    if isinstance(exc, SabyNotConfigured):
        raise HTTPException(503, str(exc)) from exc
    if isinstance(exc, SabyPointPickError):
        raise HTTPException(
            409,
            detail={"message": str(exc), "points": exc.points},
        ) from exc
    if isinstance(exc, SabyApiError):
        log.warning("catalog sync sbis failed: %s", exc)
        text = str(exc)
        status = 429 if ("ограничил частоту" in text or "уже выполняется" in text) else 502
        raise HTTPException(status, text) from exc
    raise exc


@router.get("/catalog/sbis-points")
async def catalog_sbis_points(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация каталога Saby доступна только для кабинета WorldCashBox")
    from app.desk.services.saby_catalog_sync import fetch_retail_points

    try:
        points = await fetch_retail_points()
    except SabyNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except SabyApiError as exc:
        raise HTTPException(502, str(exc)) from exc
    meta_row = await _record(db, auth.org.id, "bulk", "meta")
    meta = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    return {
        "points": points,
        "savedPointId": _meta_catalog_point_id(meta),
        "defaultName": "WorldCashbox",
    }


@router.post("/catalog/sync-sbis")
async def catalog_sync_sbis(
    body: CatalogSyncSbisIn | None = Body(default=None),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация каталога Saby доступна только для кабинета WorldCashBox")
    point_id = body.pointId if body else None
    meta_row = await _record(db, auth.org.id, "bulk", "meta")
    meta = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    current = _catalog_job_view(meta)
    if current["running"]:
        return {"ok": True, "running": True}
    await _mark_catalog_job(
        db,
        auth.org.id,
        running=True,
        error=None,
        summary=None,
        at=int(datetime.now(timezone.utc).timestamp() * 1000),
    )
    task = asyncio.create_task(_catalog_sync_background(auth.org.id, point_id))
    _catalog_tasks.add(task)
    task.add_done_callback(_catalog_tasks.discard)
    return {"ok": True, "running": True}


@router.get("/catalog/sync-sbis/status")
async def catalog_sync_sbis_status(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _wcb_base(auth):
        raise HTTPException(404, "Синхронизация каталога Saby доступна только для кабинета WorldCashBox")
    meta_row = await _record(db, auth.org.id, "bulk", "meta")
    meta = dict(meta_row.payload) if meta_row and isinstance(meta_row.payload, dict) else {}
    return {"ok": True, **_catalog_job_view(meta)}


@router.post("/cron/catalog-sbis")
async def cron_catalog_sync_sbis(
    x_cron_secret: str | None = Header(default=None, alias="X-Cron-Secret"),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    expected = (office_settings.sbis_catalog_cron_secret or "").strip()
    if not expected:
        raise HTTPException(503, "SBIS_CATALOG_CRON_SECRET не задан на сервере")
    if not x_cron_secret or x_cron_secret != expected:
        raise HTTPException(401, "Неверный секрет cron")

    from app.services.engineering_saby import desk_org_id_for_slug

    org_id = await desk_org_id_for_slug(db, "wcb")
    if not org_id:
        raise HTTPException(404, "Организация desk wcb не найдена")
    try:
        return await _run_sbis_catalog_sync(db, org_id)
    except SabyApiError as exc:
        _catalog_sync_sbis_http_error(exc)


class AiIn(BaseModel):
    prompt: str
    lead_id: str | None = None


_HELLO = re.compile(
    r"^(?:здравствуйте|добрый\s+(?:день|вечер|утро)|приветствую|привет)[!,.]*\s*",
    re.IGNORECASE,
)


async def _client_agent(db: AsyncSession, org_id: str) -> Agent | None:
    rows = (
        await db.execute(
            select(Agent)
            .where(Agent.org_id == org_id, Agent.is_active.is_(True), Agent.audience == "client")
            .order_by(Agent.created_at.asc())
        )
    ).scalars().all()
    for agent in rows:
        if agent.department == "sales":
            return agent
    return rows[0] if rows else None


def _parse_json(text: str) -> dict[str, Any]:
    raw = re.sub(r"```(?:json)?", "", text or "").strip("` \n")
    start = raw.find("{")
    if start < 0:
        raise ValueError("Модель не вернула JSON")
    data, _ = json.JSONDecoder().raw_decode(raw[start:])
    if not isinstance(data, dict):
        raise ValueError("Ожидался объект JSON")
    return data


def _continue_reply(reply: str, prompt: str) -> str:
    """Второе и следующие сообщения не начинаются с приветствия."""
    already = "ИИ-менеджер:" in prompt or "\nАлександр:" in prompt or "Сотрудник:" in prompt
    if not already:
        return reply
    cleaned = _HELLO.sub("", reply or "", count=1).lstrip()
    return cleaned or reply


@router.post("/ai")
async def crm_ai(
    body: AiIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.desk.services.site_catalog import catalog_for

    org = await db.get(Organization, auth.org.id)
    agent = await _client_agent(db, auth.org.id)
    who = ""
    if agent:
        who = (
            f"Ты — {agent.name}, {agent.role_title} WorldCashbox. "
            f"Для клиента ты сотрудник, не программа.\n"
            f"Цель: {agent.goal}\nТон: {agent.tone}\n{agent.system_prompt}\n"
        )
    catalog = await catalog_for(body.prompt)
    user = body.prompt[:20000]
    if catalog:
        user += (
            "\n\nКаталог worldcashbox.ru — предлагай ТОЛЬКО эти позиции, названия копируй буквально. "
            "Это не текст ответа:\n"
            + catalog
        )
    from app.desk.services.manager_study import study_brief_from_org

    study = study_brief_from_org(org)
    if study:
        user += (
            "\n\nОбучение по диалогам — связки «вопрос клиента → ответ менеджера»: "
            "сопоставь текущий вопрос с похожими, возьми логику хода (не копируй текст). "
            "Не замена каталогу:\n"
            + study[:4000]
        )
    from app.desk.services.crm_corrections import corrections_brief

    corrections = corrections_brief(org)
    if corrections:
        user += "\n\n" + corrections[:3000]
    llm = LLMProvider(dict((org.settings or {}).get("llm") or {}) if org else {})
    await db.commit()
    messages = [
        {
            "role": "system",
            "content": (
                who
                + "Следуй инструкции этого сотрудника. Не подменяй её общим сценарием. "
                + "Товары — только из блоков каталога сайта/CRM в запросе, названия буквально. "
                + "Диалоги менеджеров — учись на связи вопроса клиента и хода ответа; "
                + "ориентир стиля (~часть решения), запрещено копировать реплики дословно; "
                + "лавируй под то, что клиент написал сейчас. "
                + "При конфликте диалог vs каталог побеждает каталог. "
                + "Цену для позиции из каталога бери из каталога; нет строки — не называй сумму и не обещай наличие. "
                + "Новая или юридически сложная ситуация — рассуждай в рамках цели или передай менеджеру. "
                + "Не называй себя ИИ, ботом, нейросетью или ассистентом. "
                + "Если сам решил оформить документ, начни reply со слова «Счёт» или «Коммерческое предложение» и заполни items: система соберёт PDF. "
                + "Поле stage — один из id: new, qual, solution, proposal, invoice, deploy, won, ticket, lost, по смыслу переписки. "
                + "Верни только JSON-объект без markdown."
            ),
        },
        {"role": "user", "content": user},
    ]
    try:
        result = await llm.chat(
            messages,
            temperature=0.2,
            max_tokens=1600,
            reasoning_effort="none",
            request_timeout=75.0,
        )
    except Exception as exc:
        log.warning("crm ai failed: %s", exc)
        raise HTTPException(502, "Александр не успел ответить. Отправьте сообщение ещё раз.") from exc
    try:
        data = _parse_json(str(result.get("content") or ""))
    except (ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(502, f"Сотрудник не вернул карточку: {exc}") from exc
    if isinstance(data.get("reply"), str):
        data["reply"] = _continue_reply(data["reply"], body.prompt)
    data["agentName"] = agent.name if agent else "Александр"
    data["document"] = await _attach_pdf(db, auth.org.id, body.lead_id, data)
    _raise_stage(data)
    return data


_STAGE_FLOOR = {
    "invoice": {"invoice", "deploy", "won", "lost"},
    "proposal": {"proposal", "invoice", "deploy", "won", "lost"},
}


def _raise_stage(data: dict[str, Any]) -> None:
    doc = data.get("document") if isinstance(data.get("document"), dict) else {}
    floor = _STAGE_FLOOR.get(str(doc.get("kind") or ""))
    if floor and str(data.get("stage") or "") not in floor:
        data["stage"] = doc.get("kind")


def _priced_items(data: dict[str, Any]) -> list[dict[str, Any]]:
    raw = data.get("items")
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        try:
            price = float(str(item.get("price") or 0).replace(" ", "").replace(",", "."))
        except ValueError:
            price = 0
        if price > 0 and str(item.get("name") or "").strip():
            out.append(item)
    return out


async def _attach_pdf(
    db: AsyncSession,
    org_id: str,
    lead_id: str | None,
    data: dict[str, Any],
) -> dict[str, str] | None:
    items = _priced_items(data)
    if not items:
        return None
    reply = str(data.get("reply") or "").lstrip().lower()
    first = reply.split("\n", 1)[0]
    if first.startswith("сч"):
        kind = "invoice"
    elif "коммерческ" in reply[:240]:
        kind = "proposal"
    else:
        return None
    lead = await db.get(Lead, lead_id) if lead_id else None
    if lead and lead.org_id != org_id:
        lead = None
    fields = lead.fields if lead and isinstance(lead.fields, dict) else {}
    buyer = str(fields.get("company") or (lead.contact_name if lead else "") or fields.get("name") or "Покупатель")
    from app.desk.services.invoice_pdf import write_document_pdf

    try:
        doc = write_document_pdf(
            org_id=org_id,
            kind=kind,
            buyer_name=buyer,
            buyer_inn=str(fields.get("inn") or ""),
            buyer_address=str(fields.get("city") or ""),
            items=items,
        )
    except Exception:
        return None
    if kind == "invoice":
        note = f"Счёт на оплату № {doc['number']} от {doc['date']} — во вложении."
    else:
        note = f"Коммерческое предложение № {doc['number']} от {doc['date']} — во вложении."
    body = str(data.get("reply") or "").strip()
    data["reply"] = f"{body}\n\n{note}" if body else note
    return {"url": doc["url"], "name": doc["name"], "kind": kind}


_PDF_NAME = re.compile(r"^(?:schet|kp)-\d{4}\.pdf$")


@router.get("/files/{name}")
async def crm_file(name: str, auth: AuthContext = Depends(get_current_auth)):
    from fastapi.responses import FileResponse

    from app.desk.services.documents import _docs_root

    if not _PDF_NAME.match(name):
        raise HTTPException(404, "Документ не найден")
    path = (_docs_root() / auth.org.id / name).resolve()
    root = (_docs_root() / auth.org.id).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Документ не найден")
    return FileResponse(path, media_type="application/pdf", filename=name, content_disposition_type="inline")
