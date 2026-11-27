"""Notify leads when a new deal sits idle for 30 minutes.

The agent normally takes the deal. If it does not, a manager can press
«Взять в работу». Karina and Daniil get one alert only when neither happened.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.database import SessionLocal
from app.desk.models import Conversation, Lead, Message, MessageRole, Pipeline, Stage
from app.models import User
from app.services import notifications

log = logging.getLogger("office.desk.untaken")

WAIT = timedelta(minutes=30)
_AGENT_OR_MANAGER = (MessageRole.assistant, MessageRole.operator)


def _aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _someone_acted(fields: dict) -> bool:
    if fields.get("takenAt"):
        return True
    messages = fields.get("messages")
    if not isinstance(messages, list):
        return False
    return any(isinstance(row, dict) and row.get("from") in ("ai", "manager") for row in messages)


def is_waiting(lead: Lead, first: Stage | None, worked: set[str], now: datetime) -> bool:
    if first is None or lead.stage_id != first.id or first.is_terminal:
        return False
    fields = lead.fields if isinstance(lead.fields, dict) else {}
    if _someone_acted(fields):
        return False
    if lead.conversation_id and lead.conversation_id in worked:
        return False
    created = _aware(lead.created_at)
    return created is not None and now - created >= WAIT


async def worked_conversation_ids(db, conversation_ids: list[str]) -> set[str]:
    ids = [item for item in conversation_ids if item]
    if not ids:
        return set()
    rows = await db.execute(
        select(Message.conversation_id).where(
            Message.conversation_id.in_(ids),
            Message.role.in_(_AGENT_OR_MANAGER),
        )
    )
    taken = set(rows.scalars().all())
    handoff = await db.execute(
        select(Conversation.id).where(Conversation.id.in_(ids), Conversation.human_takeover.is_(True))
    )
    return taken | set(handoff.scalars().all())


def _blob(user: User) -> str:
    return " ".join(
        part
        for part in (user.name, user.last_name, user.first_name, user.middle_name)
        if part
    ).lower()


def supervisors(users: list[User]) -> list[User]:
    karina = [user for user in users if "анищенко" in _blob(user) and "карина" in _blob(user)]
    daniil = [user for user in users if "даниил" in _blob(user) and "чеботар" in _blob(user)]
    if not daniil:
        named = [user for user in users if (user.first_name or "").strip().lower() == "даниил"]
        if len(named) == 1:
            daniil = named
    chosen: list[User] = []
    seen: set[str] = set()
    for user in (*karina, *daniil):
        if user.id in seen:
            continue
        seen.add(user.id)
        chosen.append(user)
    return chosen


async def sweep(session_factory=SessionLocal) -> int:
    now = datetime.now(timezone.utc)
    sent = 0
    async with session_factory() as db:
        users = list((await db.execute(select(User).where(User.deleted_at.is_(None)))).scalars().all())
        leads_to = supervisors(users)
        if not leads_to:
            log.warning("untaken sweep: Karina and Daniil were not found among office users")
            return 0
        pipelines = (
            await db.execute(select(Pipeline).options(selectinload(Pipeline.stages)))
        ).scalars().all()
        for pipeline in pipelines:
            stages = sorted(pipeline.stages or [], key=lambda stage: stage.position)
            first = stages[0] if stages else None
            if first is None:
                continue
            leads = (
                await db.execute(select(Lead).where(Lead.pipeline_id == pipeline.id, Lead.stage_id == first.id))
            ).scalars().all()
            worked = await worked_conversation_ids(db, [lead.conversation_id or "" for lead in leads])
            for lead in leads:
                if not is_waiting(lead, first, worked, now):
                    continue
                fields = dict(lead.fields) if isinstance(lead.fields, dict) else {}
                if fields.get("untaken_alerted"):
                    continue
                created = _aware(lead.created_at) or now
                minutes = max(30, int((now - created).total_seconds() // 60))
                who = lead.contact_name or lead.contact_phone or "Без имени"
                phone = f", {lead.contact_phone}" if lead.contact_phone and lead.contact_phone not in who else ""
                body = (
                    f"«{who}{phone}» в воронке «{pipeline.name}», стадия «{first.name}», "
                    f"уже {minutes} мин без действий. Менеджер не взял в работу."
                )
                url = f"/desk/pipelines?pipeline={pipeline.id}"
                delivered = True
                for user in leads_to:
                    try:
                        await notifications.create(
                            db,
                            user_id=user.id,
                            org_id=user.org_id or "wcb",
                            title="Заявку не взяли в работу",
                            body=body,
                            priority="high",
                            source="desk",
                            kind="office.desk.untaken",
                            entity_type="desk_lead",
                            entity_id=lead.id,
                            entity_url=url,
                            idempotency_key=f"desk-untaken:{lead.id}:{user.id}",
                        )
                    except Exception:
                        delivered = False
                        log.exception("untaken notify failed for lead %s", lead.id)
                if delivered:
                    fields["untaken_alerted"] = now.isoformat()
                    lead.fields = fields
                    flag_modified(lead, "fields")
                    sent += 1
        await db.commit()
    return sent


async def run_forever() -> None:
    while True:
        try:
            await sweep()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("untaken sweep failed")
        await asyncio.sleep(60)
