"""Фоновый досмотр сделок, у которых уже есть счёт СБИС.

Полный обход клиентской базы и автосоздание задач инженерии сюда не входят:
история карточки обновляется по кнопке, задачу создаёт сделка.
"""

from __future__ import annotations

import asyncio
import gc
import logging
import sys

from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.desk.models import Lead, Organization
from app.desk.services import saby_api
from app.services.saby_deal_sync import lead_inn, lead_watches_saby

log = logging.getLogger("office.desk.saby_history_worker")


def release_memory() -> None:
    gc.collect()
    if not sys.platform.startswith("linux"):
        return
    try:
        import ctypes

        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:  # noqa: BLE001
        return


async def _watching_inns(org_id: str) -> list[str]:
    async with SessionLocal() as db:
        rows = (await db.execute(select(Lead.fields).where(Lead.org_id == org_id))).all()
    inns: list[str] = []
    seen: set[str] = set()
    for (fields,) in rows:
        if not lead_watches_saby(fields if isinstance(fields, dict) else None):
            continue
        inn = lead_inn(fields if isinstance(fields, dict) else None)
        if len(inn) not in (10, 12) or inn in seen:
            continue
        seen.add(inn)
        inns.append(inn)
    return inns


async def sweep() -> None:
    if not settings.saby_history_worker_enabled:
        return
    if not saby_api.is_configured():
        return
    async with SessionLocal() as db:
        org_ids = list((await db.execute(select(Organization.id))).scalars().all())
    from app.services.saby_deal_sync import attach_posted_documents

    watched = 0
    for org_id in org_ids:
        try:
            inns = await _watching_inns(org_id)
        except Exception:
            log.exception("saby deal watch list failed for org %s", org_id)
            continue
        for inn in inns:
            watched += 1
            try:
                async with saby_api.rpc_session():
                    fresh = await saby_api.fetch_deal_documents(inn)
                async with SessionLocal() as db:
                    await attach_posted_documents(db, org_id, inn, fresh)
                    await db.commit()
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("saby deal watch failed for org %s inn %s", org_id, inn)
            finally:
                release_memory()
            await asyncio.sleep(0.2)
    if watched:
        log.info("saby deal watch checked %s inn", watched)


async def run_forever() -> None:
    # Не долбим API сразу при старте процесса — даём миграциям и ручным запросам место.
    await asyncio.sleep(45)
    interval = max(120, int(settings.saby_history_worker_interval_sec or 900))
    while True:
        try:
            await sweep()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("saby history worker tick failed")
        await asyncio.sleep(interval)
