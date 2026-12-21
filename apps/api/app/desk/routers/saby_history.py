"""История клиента из Saby API: sync по ИНН и фоновый sync-all."""

from __future__ import annotations

import asyncio
import logging
import re
from bisect import bisect_right
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.database import SessionLocal
from app.services.sync_metrics import log_memory
from app.desk.access import require_admin
from app.desk.deps import AuthContext, get_current_auth
from app.desk.db import get_db
from app.desk.models import CrmRecord
from app.desk.routers.crm import load_bulk_list
from app.desk.services import saby_api

log = logging.getLogger("office.desk.saby_history")
log.setLevel(logging.INFO)

router = APIRouter(prefix="/desk/saby", tags=["saby"])

_BUCKET = "saby_hist"
_PROGRESS_KEY = "_sync_all"
_INN_RE = re.compile(r"^\d{10}(\d{2})?$")
_sync_lock = asyncio.Lock()
_sync_task: asyncio.Task | None = None


class SyncIn(BaseModel):
    inn: str = Field(min_length=10, max_length=20)
    with_messages: bool = True


class DocMessagesIn(BaseModel):
    inn: str = Field(min_length=10, max_length=20)
    saby_id: str = Field(min_length=8, max_length=80)


class InvoiceItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    qty: float = Field(default=1, gt=0, le=100_000)
    unit: str = Field(default="шт", max_length=40)
    price: float = Field(gt=0, le=100_000_000)


class InvoiceIn(BaseModel):
    buyer_name: str = Field(min_length=1, max_length=300)
    buyer_inn: str = Field(min_length=10, max_length=20)
    buyer_kpp: str = ""
    buyer_address: str = ""
    note: str = ""
    items: list[InvoiceItemIn] = Field(min_length=1, max_length=40)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _norm_inn(raw: str) -> str:
    return saby_api.normalize_inn(raw)


async def _get_record(db: AsyncSession, org_id: str, key: str) -> CrmRecord | None:
    return (
        await db.execute(
            select(CrmRecord).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == _BUCKET,
                CrmRecord.key == key,
            )
        )
    ).scalar_one_or_none()


async def _put_payload(db: AsyncSession, org_id: str, key: str, payload: Any) -> None:
    row = await _get_record(db, org_id, key)
    if row:
        row.payload = payload
        flag_modified(row, "payload")
    else:
        db.add(CrmRecord(org_id=org_id, bucket=_BUCKET, key=key, payload=payload))


def _empty_history(inn: str) -> dict[str, Any]:
    return {
        "inn": inn,
        "synced_at": None,
        "items": [],
        "counts": {},
        "total": 0,
        "kind_labels": saby_api.KIND_LABELS,
        "configured": saby_api.is_configured(),
        "auth_mode": saby_api.auth_mode(),
    }


@router.get("/history/status")
async def history_status(auth: AuthContext = Depends(get_current_auth), db: AsyncSession = Depends(get_db)) -> dict:
    progress = await _get_record(db, auth.org.id, _PROGRESS_KEY)
    payload = progress.payload if progress and isinstance(progress.payload, dict) else {}
    return {
        "configured": saby_api.is_configured(),
        "auth_mode": saby_api.auth_mode(),
        "sync_all": payload,
        "running": bool(_sync_task and not _sync_task.done()),
    }


@router.get("/history")
async def get_history(
    inn: str = Query(min_length=10, max_length=20),
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    inn_n = _norm_inn(inn)
    if not _INN_RE.match(inn_n):
        raise HTTPException(400, "ИНН должен содержать 10 или 12 цифр")
    row = await _get_record(db, auth.org.id, inn_n)
    if not row or not isinstance(row.payload, dict):
        return _empty_history(inn_n)
    data = dict(row.payload)
    data["configured"] = saby_api.is_configured()
    data["auth_mode"] = saby_api.auth_mode()
    data.setdefault("kind_labels", saby_api.KIND_LABELS)
    return data


@router.post("/history/sync")
async def sync_history(
    body: SyncIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    inn_n = _norm_inn(body.inn)
    if not _INN_RE.match(inn_n):
        raise HTTPException(400, "ИНН должен содержать 10 или 12 цифр")
    if not saby_api.is_configured():
        raise HTTPException(
            503,
            "Saby API не настроен на сервере. Задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
            "или SBIS_LOGIN/PASSWORD (см. docs/saby-history-import.md).",
        )
    # Сначала документы без ленты — иначе длинный sync упирается в таймаут и UI остаётся на старом кэше.
    try:
        fresh = await saby_api.fetch_client_history(inn_n, with_messages=False)
    except saby_api.SabyNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except saby_api.SabyApiError as exc:
        raise HTTPException(502, f"Saby: {exc}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("saby sync failed for %s", inn_n)
        raise HTTPException(502, f"Не удалось получить историю из Saby: {exc}") from exc

    existing = await _get_record(db, auth.org.id, inn_n)
    prev = existing.payload if existing and isinstance(existing.payload, dict) else None
    merged = saby_api.merge_history(prev, list(fresh.get("items") or []), inn=inn_n)
    warnings = list(fresh.get("warnings") or [])
    merged["warnings"] = warnings
    merged["auth_mode"] = fresh.get("auth_mode") or saby_api.auth_mode()
    merged["configured"] = True
    merged["synced_by"] = auth.user.email if auth.user else None
    await _put_payload(db, auth.org.id, inn_n, merged)
    try:
        from app.services.engineering_saby import spawn_jobs_from_history_diff

        await spawn_jobs_from_history_diff(
            db,
            desk_org_id=auth.org.id,
            inn=inn_n,
            prev=prev if isinstance(prev, dict) else None,
            merged=merged,
        )
    except Exception as exc:  # noqa: BLE001
        log.warning("engineering saby spawn failed for %s: %s", inn_n, exc)
    try:
        from app.services.saby_deal_sync import attach_posted_documents

        await attach_posted_documents(db, auth.org.id, inn_n, merged)
    except Exception as exc:  # noqa: BLE001
        log.warning("saby deal sync failed for %s: %s", inn_n, exc)
    await db.commit()

    if body.with_messages:
        try:
            await saby_api.attach_messages(list(merged.get("items") or []), limit=20, warnings=warnings)
            merged["warnings"] = warnings
            await _put_payload(db, auth.org.id, inn_n, merged)
            await db.commit()
        except Exception as exc:  # noqa: BLE001
            log.warning("saby messages enrich failed for %s: %s", inn_n, exc)
            warnings.append(f"messages: {exc}")
            merged["warnings"] = warnings
    return merged


@router.post("/history/messages")
async def load_doc_messages(
    body: DocMessagesIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    inn_n = _norm_inn(body.inn)
    if not _INN_RE.match(inn_n):
        raise HTTPException(400, "ИНН должен содержать 10 или 12 цифр")
    if not saby_api.is_configured():
        raise HTTPException(503, "Saby API не настроен на сервере")
    row = await _get_record(db, auth.org.id, inn_n)
    payload = row.payload if row and isinstance(row.payload, dict) else None
    if not payload:
        raise HTTPException(404, "Сначала обновите историю клиента из Saby")
    items = list(payload.get("items") or [])
    item = next((it for it in items if isinstance(it, dict) and it.get("saby_id") == body.saby_id), None)
    if not item:
        raise HTTPException(404, "Документ не найден в сохранённой истории")
    try:
        msgs = await saby_api.load_item_messages(item)
    except saby_api.SabyApiError as exc:
        raise HTTPException(502, f"Saby: {exc}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("saby doc messages failed %s", body.saby_id)
        raise HTTPException(502, f"Не удалось получить переписку: {exc}") from exc
    item["messages"] = msgs
    payload["items"] = items
    await _put_payload(db, auth.org.id, inn_n, payload)
    await db.commit()
    return {"saby_id": body.saby_id, "messages": msgs, "count": len(msgs)}


@router.post("/invoices")
async def create_invoice(body: InvoiceIn, auth: AuthContext = Depends(get_current_auth)) -> dict:
    """Счёт из сделки CRM → исходящий СчетИсх в кабинете Saby. Без отправки контрагенту."""
    if not saby_api.is_configured():
        raise HTTPException(
            503,
            "Saby API не настроен на сервере. Задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
            "или SBIS_LOGIN/PASSWORD (см. docs/saby-history-import.md).",
        )
    from app.desk.services.saby_invoice import InvoiceInputError, create_outgoing_invoice

    items = [item.model_dump() for item in body.items]
    try:
        card = await create_outgoing_invoice(
            buyer_name=body.buyer_name,
            buyer_inn=body.buyer_inn,
            buyer_kpp=body.buyer_kpp,
            buyer_address=body.buyer_address,
            items=items,
            note=body.note,
        )
    except InvoiceInputError as exc:
        raise HTTPException(400, str(exc)) from exc
    except saby_api.SabyNotConfigured as exc:
        raise HTTPException(503, str(exc)) from exc
    except saby_api.SabyApiError as exc:
        raise HTTPException(502, f"Saby: {exc}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("saby invoice failed for %s", _norm_inn(body.buyer_inn))
        raise HTTPException(502, f"Не удалось создать счёт в Saby: {exc}") from exc
    log.info(
        "saby invoice created inn=%s number=%s by=%s",
        _norm_inn(body.buyer_inn),
        card.get("number"),
        auth.user.email if auth.user else None,
    )
    return card


def _client_inn(row: Any) -> str:
    if not isinstance(row, dict):
        return ""
    return _norm_inn(str(row.get("inn") or row.get("ИНН") or ""))


async def _write_progress(org_id: str, payload: dict[str, Any]) -> None:
    async with SessionLocal() as db:
        await _put_payload(db, org_id, _PROGRESS_KEY, payload)
        await db.commit()


_BATCH_SIZE = 25


async def _sync_batch(org_id: str, inns: list[str], progress: dict, with_messages: bool) -> None:
    for inn in inns:
        progress["current_inn"] = inn
        progress["updated_at"] = _now()
        await _write_progress(org_id, progress)
        try:
            fresh = await saby_api.fetch_client_history(inn, with_messages=with_messages)
            async with SessionLocal() as db:
                existing = await _get_record(db, org_id, inn)
                prev = existing.payload if existing and isinstance(existing.payload, dict) else None
                merged = saby_api.merge_history(prev, list(fresh.get("items") or []), inn=inn)
                merged["warnings"] = list(fresh.get("warnings") or [])
                merged["auth_mode"] = fresh.get("auth_mode") or saby_api.auth_mode()
                merged["configured"] = True
                merged["synced_by"] = "sync-all"
                await _put_payload(db, org_id, inn, merged)
                try:
                    from app.services.engineering_saby import spawn_jobs_from_history_diff

                    await spawn_jobs_from_history_diff(
                        db,
                        desk_org_id=org_id,
                        inn=inn,
                        prev=prev if isinstance(prev, dict) else None,
                        merged=merged,
                    )
                except Exception as spawn_exc:  # noqa: BLE001
                    log.warning("engineering saby spawn failed for %s: %s", inn, spawn_exc)
                try:
                    from app.services.saby_deal_sync import attach_posted_documents

                    await attach_posted_documents(db, org_id, inn, merged)
                except Exception as deal_exc:  # noqa: BLE001
                    log.warning("saby deal sync failed for %s: %s", inn, deal_exc)
                if progress.get("auto"):
                    # Persist the checkpoint atomically with the imported history.
                    checkpoint = dict(progress, last_completed=inn, ok=progress["ok"] + 1,
                                      done=progress["done"] + 1, updated_at=_now())
                    await _put_payload(db, org_id, _PROGRESS_KEY, checkpoint)
                await db.commit()
            progress["ok"] += 1
        except Exception as exc:  # noqa: BLE001
            progress["failed"] += 1
            errs = list(progress.get("errors") or [])
            if len(errs) < 40:
                errs.append({"inn": inn, "error": str(exc)[:300]})
            progress["errors"] = errs
            log.warning("sync-all %s failed: %s", inn, exc)
        progress["done"] += 1
        progress["updated_at"] = _now()
        if progress.get("auto"):
            progress["last_completed"] = inn
        if not progress.get("auto") and (progress["done"] % 5 == 0 or inn == inns[-1]):
            await _write_progress(org_id, progress)
        await asyncio.sleep(0.35)


async def _sync_all_worker(
    org_id: str, *, with_messages: bool, limit: int | None, automatic: bool = False,
) -> None:
    started = _now()
    progress: dict[str, Any] = {
        "status": "running",
        "started_at": started,
        "updated_at": started,
        "total": 0,
        "done": 0,
        "ok": 0,
        "failed": 0,
        "skipped": 0,
        "current_inn": None,
        "errors": [],
    }
    try:
        async with SessionLocal() as db:
            clients = await load_bulk_list(db, org_id, "clients")
            previous = await _get_record(db, org_id, _PROGRESS_KEY) if automatic else None
            saved = previous.payload if previous and isinstance(previous.payload, dict) else {}
        inns: list[str] = []
        seen: set[str] = set()
        for row in clients:
            inn = _client_inn(row)
            if not _INN_RE.match(inn) or inn in seen:
                continue
            seen.add(inn)
            inns.append(inn)
        if limit is not None:
            inns = inns[: max(0, limit)]
        del clients, seen
        start = 0
        if automatic:
            # Stable order even when the CRM list is reordered during a restart.
            inns.sort()
            progress["auto"] = True
            if saved.get("auto") and saved.get("status") == "running":
                last = saved.get("last_completed") or ""
                start = bisect_right(inns, last)
                progress.update(last_completed=last, done=start, ok=saved.get("ok", 0),
                                failed=saved.get("failed", 0), errors=saved.get("errors", []))
        progress["total"] = len(inns)
        await _write_progress(org_id, progress)

        if not saby_api.is_configured():
            progress["status"] = "error"
            progress["error"] = "Saby API не настроен"
            progress["updated_at"] = _now()
            await _write_progress(org_id, progress)
            return

        for offset in range(start, len(inns), _BATCH_SIZE):
            async with saby_api.rpc_session():
                await _sync_batch(org_id, inns[offset:offset + _BATCH_SIZE], progress, with_messages)
            log_memory(log, "saby", progress["done"])
            if automatic and offset + _BATCH_SIZE < len(inns):
                await asyncio.sleep(5)

        progress["status"] = "done"
        progress["current_inn"] = None
        progress["finished_at"] = _now()
        progress["updated_at"] = progress["finished_at"]
        await _write_progress(org_id, progress)
    except Exception as exc:  # noqa: BLE001
        log.exception("sync-all crashed")
        progress["status"] = "error"
        progress["error"] = str(exc)[:500]
        progress["updated_at"] = _now()
        try:
            await _write_progress(org_id, progress)
        except Exception:  # noqa: BLE001
            pass


async def await_sync_all(
    org_id: str,
    *,
    with_messages: bool = False,
    limit: int | None = None,
    automatic: bool = False,
) -> None:
    """Дождаться полного sync-all по org (для фонового воркера и ручного запуска)."""
    global _sync_task
    while True:
        async with _sync_lock:
            if _sync_task and not _sync_task.done():
                pending = _sync_task
                ours = pending.get_name() == f"saby-sync-all-{org_id}"
            else:
                pending = asyncio.create_task(
                    _sync_all_worker(org_id, with_messages=with_messages, limit=limit, automatic=automatic),
                    name=f"saby-sync-all-{org_id}",
                )
                _sync_task = pending
                ours = True
        await pending
        if ours:
            return


@router.get("/history/sync-all")
async def sync_all_status(auth: AuthContext = Depends(get_current_auth), db: AsyncSession = Depends(get_db)) -> dict:
    row = await _get_record(db, auth.org.id, _PROGRESS_KEY)
    payload = row.payload if row and isinstance(row.payload, dict) else {}
    running = bool(_sync_task and not _sync_task.done())
    # A restart can leave a checkpoint behind. Keep it intact for automatic resume.
    if payload.get("status") == "running" and (
        not running or _sync_task.get_name() != f"saby-sync-all-{auth.org.id}"
    ):
        payload = {**payload, "status": "error", "error": "Выгрузка прервана. Обработано "
                   f"{payload.get('done', 0)} из {payload.get('total', 0)} клиентов."}
    return {
        "configured": saby_api.is_configured(),
        "running": running,
        "progress": payload,
    }


@router.post("/history/sync-all")
async def sync_all_start(
    with_messages: bool = Query(default=True),
    limit: int | None = Query(default=None, ge=1, le=50000),
    auth: AuthContext = Depends(get_current_auth),
) -> dict:
    require_admin(auth)
    if not saby_api.is_configured():
        raise HTTPException(
            503,
            "Saby API не настроен на сервере. Задайте SBIS_* секреты (docs/saby-history-import.md).",
        )
    global _sync_task
    async with _sync_lock:
        if _sync_task and not _sync_task.done():
            return {"started": False, "running": True, "message": "Синхронизация уже выполняется"}
        _sync_task = asyncio.create_task(
            _sync_all_worker(auth.org.id, with_messages=with_messages, limit=limit),
            name=f"saby-sync-all-{auth.org.id}",
        )
    return {"started": True, "running": True}
