"""Durable maintenance issuance, task completion reconciliation and notifications.

The plan lock serializes worker instances and user edits. The issue is committed
before HTTP; Tasks has its own permanent receipt so a lost response is safe.
"""
import asyncio
import logging
from datetime import UTC, datetime, timedelta, timezone

import httpx
from fastapi import HTTPException
from jose import jwt
from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.models import Client, ClientEquipment, ClientMaintenancePlan as Plan
from app.models import ClientMaintenanceIssue as Issue, ClientMaintenanceCompletion as Completion
from app.models import ClientInteraction, OrgSetting
from app.routers.client_maintenance import next_occurrence, today
from app.services.clients import access as acl
from app.services.maintenance import ROLE_DEPARTMENT, member_context, task_member
from app.routers.workspaces import current_workspace
from app.services import notifications
from app.services.notification_prefs import kind_config

log = logging.getLogger("office.maintenance")
HEARTBEAT = "maintenance.worker"


async def task_call(issue, method):
    now = datetime.now(UTC)
    token = jwt.encode({"sub": issue.id, "org_id": issue.org_id, "type": "maintenance",
        "iss": "office-maintenance", "aud": "tasks-maintenance", "iat": now, "exp": now + timedelta(seconds=60)},
        settings.office_jwt_secret, algorithm="HS256")
    async with httpx.AsyncClient(timeout=10) as client:
        result = await client.request(method, f"{settings.tasks_api_url.rstrip('/')}/api/internal/maintenance/{issue.id}",
            headers={"Authorization": f"Bearer {token}"}, json=issue.payload if method == "PUT" else None)
        result.raise_for_status()
        data = result.json()
        if data.get("card_id") != issue.id or data.get("department") != issue.payload["department"]:
            raise ValueError("Tasks receipt mismatch")
        return data


async def authorized(db, plan):
    actor = await member_context(db, plan.org_id, plan.automation_by or plan.created_by)
    if actor is None or "board" not in actor.modules:
        raise HTTPException(422, "Автор повторения потерял доступ к задачам. Сохраните расписание от действующего сотрудника.")
    # Do not use get_client: its access-denied audit commits would release our plan lock.
    client = None
    if plan.client_id:
        access = await acl.load_access(db, actor)
        client = (await db.execute(select(Client).where(Client.id == plan.client_id, access.clause()))).scalar_one_or_none()
        if client is None or not access.allows(owner_id=client.owner_id, grant=await acl.grant_of(db, access, client.id), need="write"):
            raise HTTPException(422, "У автора повторения больше нет права изменять клиента")
    await task_member(db, plan.org_id, actor.id)
    responsible = await task_member(db, plan.org_id, plan.responsible_id, plan.department)
    for uid in (plan.task_options or {}).get("assigneeIds", []):
        await task_member(db, plan.org_id, uid, plan.department)
    if plan.equipment_id:
        equipment = await db.get(ClientEquipment, plan.equipment_id)
        if not equipment or client is None or equipment.org_id != plan.org_id or equipment.client_id != client.id or equipment.status == "decommissioned":
            raise HTTPException(422, "Оборудование недоступно или списано. Проверьте расписание.")
    return actor, client, responsible


async def prepare(db, p):
    actor, c, responsible = await authorized(db, p)
    equipment = await db.get(ClientEquipment, p.equipment_id) if p.equipment_id else None
    equipment_name = f"{equipment.name}{' / ' + equipment.serial_number if equipment.serial_number else ''}" if equipment else ""
    policy = await current_workspace(db, actor)
    origin = ROLE_DEPARTMENT.get(policy.active_role, "managers")
    snapshot = {"title": p.title, "equipment_name": equipment_name, "responsible_name": responsible.name,
        "checklist": list(p.checklist), "source": "tasks", "author_id": actor.id, "responsible_id": responsible.id}
    options = dict(p.task_options or {})
    options["assignees"] = []
    for uid in dict.fromkeys([responsible.id, *options.get("assigneeIds", [])]):
        member = await task_member(db, p.org_id, uid, p.department)
        options["assignees"].append({"id":member.id,"name":member.name,"email":member.email})
    options.pop("assigneeIds", None)
    snapshot["responsible_ids"] = [u["id"] for u in options["assignees"]]
    body = f"{p.note}\n\n" if p.note else ""
    if c:
        body += f"Клиент: {c.name}.\n"
    body += f"Расписание: /tasks?view=recurring&schedule={p.id}"
    if equipment_name:
        body += f"\nОборудование: {equipment_name}."
    issue = Issue(org_id=p.org_id, plan_id=p.id, scheduled_date=p.next_date, snapshot=snapshot,
        payload={"title": p.title, "description": body, "clientId": c.id if c else None, "dueDate": p.next_date.isoformat(),
            "department": p.department, "originDepartment": origin, "checklist": list(p.checklist),
            "responsible": {"id": responsible.id, "name": responsible.name, "email": responsible.email},
            "options": options})
    db.add(issue)
    p.automation_error = None
    await db.flush()
    return issue


async def notice(db, issue, stage):
    if stage in issue.notices:
        return
    titles = {"issued": "Создана повторяющаяся задача", "due": "Сегодня срок задачи",
        "overdue": "Просрочена задача", "done": "Повторяющаяся задача выполнена"}
    for user_id in {issue.snapshot["author_id"], issue.snapshot["responsible_id"], *issue.snapshot.get("responsible_ids", [])}:
        try:
            user = await task_member(db, issue.org_id, user_id)
        except HTTPException:
            continue
        # Recipients must still be able to open the destination or be the originating manager.
        policy = await current_workspace(db, user)
        roles = {r.key for r in policy.roles}
        departments = {ROLE_DEPARTMENT.get(r) for r in roles}
        if not (user.role in ("admin", "integrator") or roles.intersection({"leader", "administrator"}) or
                departments.intersection({issue.payload["department"], issue.payload["originDepartment"]})):
            continue
        if not await kind_config(db, user_id, issue.org_id, "task_overdue" if stage == "overdue" else "task_events"):
            continue
        await notifications.create(db, user_id=user_id, org_id=issue.org_id,
            title=titles[stage], body=f"{issue.snapshot['title']}. Срок: {issue.scheduled_date.strftime('%d.%m.%Y')}.",
            priority="high" if stage == "overdue" else "normal", source="maintenance", kind="office.maintenance",
            entity_namespace="tasks", entity_type="card", entity_id=issue.task_id,
            entity_url=f"/tasks?card={issue.task_id}&department={issue.payload['department']}",
            idempotency_key=f"maintenance:{issue.id}:{stage}:{user_id}")
    issue.notices = [*issue.notices, stage]


async def reconcile(db, p, issue, on_date):
    if issue.status == "pending":
        # A pause prevents first delivery. A possibly lost response is reconciled by PUT after resume.
        if p.status != "active" or not p.auto_tasks:
            return
        await authorized(db, p)
    issue.attempts += 1
    result = await task_call(issue, "PUT" if issue.status == "pending" else "GET")
    issue.task_id = result["card_id"]
    issue.task_state = result["state"]
    issue.status = "issued"
    issue.error = None
    if result["state"] == "missing":
        issue.error = "Заявка удалена. Восстановите её в задачах, чтобы продолжить повторение."
        return
    if result["state"] == "done":
        if p.next_date != issue.scheduled_date:
            raise ValueError("Schedule and receipt dates disagree")
        next_date = next_occurrence(p.next_date, p.interval_months, p.anchor_day) if p.interval_months else None
        if next_date and next_date.year > 2099:
            raise HTTPException(422, "Следующая дата выходит за 2099 год. Проверьте расписание.")
        actor = await member_context(db, p.org_id, result.get("completed_by")) if result.get("completed_by") else None
        completed_date = datetime.fromtimestamp(result["completed_at"], UTC).astimezone(timezone(timedelta(hours=5))).date()
        if completed_date > on_date:
            raise ValueError("Task completion is in the future")
        snapshot = {**issue.snapshot, "task_id": issue.task_id, "department": issue.payload["department"],
            "completed_by_name": actor.name if actor else "Система"}
        db.add(Completion(org_id=p.org_id, plan_id=p.id, scheduled_date=issue.scheduled_date,
            completed_date=completed_date, recorded_by=actor.id if actor else issue.snapshot["author_id"],
            snapshot=snapshot, note="Выполнение получено из заявки Tasks"))
        if p.client_id:
            db.add(ClientInteraction(org_id=p.org_id, client_id=p.client_id, kind="system", source="maintenance",
                body=f"Выполнена задача: {p.title}", payload={"maintenance_plan_id": p.id, "task_id": issue.task_id},
                author_id=actor.id if actor else None))
        if next_date:
            p.next_date = next_date
        else:
            p.status = "completed"
        p.version += 1
        issue.status = "done"
        await notice(db, issue, "done")
    else:
        await notice(db, issue, "issued")
        if p.status == "active":
            if issue.scheduled_date < on_date:
                await notice(db, issue, "overdue")
            elif issue.scheduled_date == on_date:
                await notice(db, issue, "due")


async def sweep(session_factory=SessionLocal, on_date=None):
    on_date = on_date or today()
    errors = 0
    # Existing deliveries go first. Each occurrence is visited at most once per sweep.
    async with session_factory() as db:
        existing = list((await db.execute(select(Issue.plan_id).where(Issue.status != "done")
            .order_by(Issue.checked_at.asc().nullsfirst(), Issue.created_at).limit(100))).scalars())
        fresh = list((await db.execute(select(Plan.id).outerjoin(Client, Client.id == Plan.client_id).where(
            Plan.auto_tasks.is_(True), Plan.status == "active", Client.deleted_at.is_(None),
            Plan.next_date <= on_date + timedelta(days=90),
            ~select(Issue.id).where(Issue.plan_id == Plan.id, Issue.scheduled_date == Plan.next_date).exists())
            .order_by(Plan.next_date))).scalars())
    for plan_id in dict.fromkeys([*existing, *fresh]):
        async with session_factory() as db:
            p = (await db.execute(select(Plan).where(Plan.id == plan_id).with_for_update(skip_locked=True))).scalar_one_or_none()
            if p is None:
                continue
            c = await db.get(Client, p.client_id) if p.client_id else None
            if p.client_id and (c is None or c.deleted_at is not None):
                continue
            issue = (await db.execute(select(Issue).where(Issue.plan_id == p.id, Issue.scheduled_date == p.next_date,
                Issue.status != "done"))).scalar_one_or_none()
            if issue is None:
                if p.status != "active" or not p.auto_tasks or p.next_date - timedelta(days=p.prepare_days) > on_date:
                    continue
                try:
                    await prepare(db, p)
                    await db.commit()  # durable before the first network call
                except HTTPException as exc:
                    p.automation_error = str(exc.detail)
                    await db.commit()
                    errors += 1
                    continue
                # Take the lock anew after persisting the outbox.
                p = (await db.execute(select(Plan).where(Plan.id == plan_id).with_for_update(skip_locked=True)
                    .execution_options(populate_existing=True))).scalar_one_or_none()
                if p is None:
                    continue
                issue = (await db.execute(select(Issue).where(Issue.plan_id == p.id, Issue.scheduled_date == p.next_date))).scalar_one()
            try:
                await reconcile(db, p, issue, on_date)
                p.automation_error = issue.error
                errors += int(issue.error is not None and not (issue.status=="pending" and p.status!="active"))
            except (HTTPException, httpx.HTTPError, ValueError) as exc:
                issue.error = str(exc.detail) if isinstance(exc, HTTPException) else "Не удалось связаться с задачами. Повторим автоматически."
                if issue.status == "pending" and isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 422:
                    issue.attempts = 0  # Definitive validation refusal: no card was written, editing is safe.
                    issue.error = "Не удалось создать задачу. Проверьте проекты, метки и поля в настройках повторения."
                p.automation_error = issue.error
                errors += 1
                log.warning("Maintenance delivery pending: %s", type(exc).__name__)
            issue.checked_at = datetime.now(UTC)
            await db.commit()
    async with session_factory() as db:
        row = (await db.execute(select(OrgSetting).where(
            OrgSetting.org_id == "platform", OrgSetting.key == HEARTBEAT))).scalar_one_or_none()
        value = {"at": datetime.now(UTC).isoformat(), "errors": errors}
        if row is None:
            db.add(OrgSetting(org_id="platform", key=HEARTBEAT, value=value))
        else:
            row.value = value
        await db.commit()
    return errors


async def run_forever():
    while True:
        try:
            await sweep()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Maintenance sweep failed")
        await asyncio.sleep(60)
