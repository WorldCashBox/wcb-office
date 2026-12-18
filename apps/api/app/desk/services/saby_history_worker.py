"""Фоновый sync истории Saby по всем клиентам.

Менеджеру не нужно открывать карточку: периодический прогон сам подтягивает
реализации и создаёт инженерные задачи в пуле.
"""

from __future__ import annotations

import asyncio
import logging

from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.desk.models import Organization
from app.desk.services import saby_api

log = logging.getLogger("office.desk.saby_history_worker")


async def sweep() -> None:
    if not settings.saby_history_worker_enabled:
        return
    if not saby_api.is_configured():
        return
    async with SessionLocal() as db:
        org_ids = list((await db.execute(select(Organization.id))).scalars().all())
    if not org_ids:
        return
    from app.desk.routers.saby_history import await_sync_all

    # Без ленты сообщений — быстрее; для задач из реализаций хватает документов.
    for org_id in org_ids:
        try:
            await await_sync_all(org_id, with_messages=False, automatic=True)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("saby history auto-sync failed for org %s", org_id)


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
