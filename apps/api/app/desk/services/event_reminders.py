"""Напоминание о событии, которое менеджер сам запланировал в сделке.

Автозадачи воронки не беспокоят: окошко только у тех, где «Запланировать»
поставил человек, и только когда наступило время.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

log = logging.getLogger("office.desk.reminders")

WINDOW_MS = 12 * 60 * 60 * 1000
KIND = "office.crm.reminder"


def pending_reminders(fields: dict[str, Any] | None, now_ms: int) -> list[dict[str, Any]]:
    if not isinstance(fields, dict):
        return []
    tasks = fields.get("tasks")
    if not isinstance(tasks, list):
        return []
    due_rows: list[dict[str, Any]] = []
    for task in tasks:
        if not isinstance(task, dict):
            continue
        if task.get("done") or task.get("reminded") or task.get("auto") is not False:
            continue
        title = str(task.get("title") or "").strip()
        who = str(task.get("who") or "").strip()
        if not title or not who:
            continue
        try:
            due = int(task.get("due") or 0)
        except (TypeError, ValueError):
            continue
        if due <= 0 or due > now_ms or now_ms - due > WINDOW_MS:
            continue
        due_rows.append(task)
    return due_rows


async def sweep() -> int:
    from sqlalchemy import select
    from sqlalchemy.orm.attributes import flag_modified

    from app.database import SessionLocal
    from app.desk.models import Lead, Organization
    from app.desk.services.deal_visibility import person_match
    from app.models import User as OfficeUser
    from app.services import notifications

    now_ms = int(datetime.now(UTC).timestamp() * 1000)
    sent = 0
    async with SessionLocal() as db:
        leads = list((await db.execute(select(Lead))).scalars().all())
        users_by_slug: dict[str, list[Any]] = {}
        for lead in leads:
            fields = lead.fields if isinstance(lead.fields, dict) else {}
            tasks = pending_reminders(fields, now_ms)
            if not tasks:
                continue
            org = await db.get(Organization, lead.org_id)
            slug = (getattr(org, "slug", None) or "wcb").strip() or "wcb"
            if slug not in users_by_slug:
                users_by_slug[slug] = list(
                    (
                        await db.execute(
                            select(OfficeUser).where(
                                OfficeUser.org_id == slug,
                                OfficeUser.deleted_at.is_(None),
                            )
                        )
                    ).scalars().all()
                )
            client = str(fields.get("company") or fields.get("name") or "").strip()
            changed = False
            for task in tasks:
                who = str(task.get("who") or "").strip()
                user = next(
                    (row for row in users_by_slug[slug] if person_match(row.name or "", who)),
                    None,
                )
                if user is None:
                    task["reminded"] = True
                    changed = True
                    log.info("crm reminder: no office user for %s", who)
                    continue
                title = str(task.get("title") or "").strip()
                body = title if not client else f"{title} · {client}"
                try:
                    await notifications.create(
                        db,
                        user_id=user.id,
                        org_id=slug,
                        title="Напоминание",
                        body=body,
                        priority="high",
                        source="crm",
                        tags=[KIND],
                        kind=KIND,
                        entity_type="crm_lead",
                        entity_id=str(lead.id),
                        entity_url="/desk/crm/pipeline?lead=" + str(lead.id),
                        idempotency_key=f"crm-remind:{lead.id}:{task.get('id')}:{user.id}",
                    )
                except Exception:
                    log.exception("crm reminder failed for lead %s", lead.id)
                    continue
                task["reminded"] = True
                changed = True
                sent += 1
            if changed:
                lead.fields = fields
                flag_modified(lead, "fields")
        await db.commit()
    return sent


async def run_forever() -> None:
    while True:
        try:
            await sweep()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("crm reminder sweep failed")
        await asyncio.sleep(30)
