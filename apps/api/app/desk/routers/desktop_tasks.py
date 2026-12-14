from __future__ import annotations

import asyncio

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.desk.access import can_see_department, default_department_for_create, is_admin, visible_departments
from app.desk.db import SessionLocal, get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, DesktopTask, DesktopTaskStatus, utcnow
from app.desk.schemas import (
    DesktopAgentActionIn,
    DesktopAgentAdviseIn,
    DesktopAgentAdviseOut,
    DesktopAgentClaimIn,
    DesktopAgentDeviceOut,
    DesktopAgentHeartbeatIn,
    DesktopAgentPairingCompleteIn,
    DesktopAgentPairingCompleteOut,
    DesktopAgentPairingStartOut,
    DesktopAgentRefreshIn,
    DesktopAgentStatusOut,
    DesktopHumanIn,
    DesktopTaskIn,
    DesktopTaskOut,
)
from app.desk.services.desktop_agent_session import (
    complete_pairing,
    device_online,
    issue_agent_tokens,
    list_devices,
    start_pairing,
    touch_device,
)
from app.desk.services.desktop_planner import add_step, advise_next_action, continue_after_human, plan_task
from app.models import User as OfficeUser
from app.security import decode_token

router = APIRouter(prefix="/desk/desktop-tasks", tags=["desktop-tasks"])


def _out(task: DesktopTask) -> DesktopTaskOut:
    return DesktopTaskOut.model_validate(task)


async def _load(db: AsyncSession, task_id: str, auth: AuthContext) -> DesktopTask:
    result = await db.execute(
        select(DesktopTask)
        .where(DesktopTask.id == task_id, DesktopTask.org_id == auth.org.id)
        .options(selectinload(DesktopTask.steps))
    )
    task = result.scalar_one_or_none()
    if not task:
        raise HTTPException(404, "Task not found")
    if not can_see_department(auth, task.department) and task.created_by_user_id != auth.user.id:
        raise HTTPException(403, "Нет доступа к задачам другой сферы")
    return task


async def _plan_detached(task_id: str) -> None:
    try:
        async with SessionLocal() as db:
            task = await db.get(DesktopTask, task_id)
            if not task:
                return
            agent = await db.get(Agent, task.agent_id) if task.agent_id else None
            if not agent:
                agent = (
                    await db.execute(
                        select(Agent).where(
                            Agent.org_id == task.org_id,
                            Agent.department == task.department,
                            Agent.is_active.is_(True),
                        )
                    )
                ).scalars().first()
            await plan_task(db, task, agent)
    except Exception as exc:
        async with SessionLocal() as db:
            task = await db.get(DesktopTask, task_id)
            if task:
                task.status = DesktopTaskStatus.failed.value
                task.error = str(exc)
                await add_step(db, task, kind="error", title="Ошибка планирования", detail=str(exc))
                await db.commit()


@router.get("", response_model=list[DesktopTaskOut])
async def list_tasks(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[DesktopTaskOut]:
    q = (
        select(DesktopTask)
        .where(DesktopTask.org_id == auth.org.id)
        .options(selectinload(DesktopTask.steps))
        .order_by(DesktopTask.created_at.desc())
    )
    depts = visible_departments(auth)
    if depts is not None:
        q = q.where(DesktopTask.department.in_(depts))
    rows = (await db.execute(q)).scalars().all()
    return [_out(t) for t in rows]


@router.post("", response_model=DesktopTaskOut)
async def create_task(
    body: DesktopTaskIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopTaskOut:
    department = default_department_for_create(auth, body.department)
    agent_id = body.agent_id
    if not agent_id:
        agent = (
            await db.execute(
                select(Agent).where(
                    Agent.org_id == auth.org.id,
                    Agent.department == department,
                    Agent.is_active.is_(True),
                )
            )
        ).scalars().first()
        agent_id = agent.id if agent else None

    task = DesktopTask(
        org_id=auth.org.id,
        created_by_user_id=auth.user.id,
        agent_id=agent_id,
        department=department,
        title=body.title.strip() or "Задача",
        instruction=body.instruction.strip(),
        status=DesktopTaskStatus.planning.value,
    )
    db.add(task)
    await db.commit()
    await db.refresh(task)
    asyncio.create_task(_plan_detached(task.id))
    task = await _load(db, task.id, auth)
    return _out(task)


@router.get("/agent/status", response_model=DesktopAgentStatusOut)
async def agent_status(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopAgentStatusOut:
    now = utcnow()
    rows = await list_devices(db, org_id=auth.org.id, user_id=auth.user.id)
    devices = [
        DesktopAgentDeviceOut(
            machine_id=d.machine_id,
            label=d.label or d.machine_id,
            last_seen_at=d.last_seen_at,
            online=device_online(d.last_seen_at, now=now),
        )
        for d in rows
    ]
    return DesktopAgentStatusOut(devices=devices)


@router.post("/agent/pairing/start", response_model=DesktopAgentPairingStartOut)
async def agent_pairing_start(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopAgentPairingStartOut:
    row = await start_pairing(db, org_id=auth.org.id, user_id=auth.user.id)
    await db.commit()
    return DesktopAgentPairingStartOut(code=row.code, expires_at=row.expires_at)


@router.post("/agent/pairing/complete", response_model=DesktopAgentPairingCompleteOut)
async def agent_pairing_complete(
    body: DesktopAgentPairingCompleteIn,
    db: AsyncSession = Depends(get_db),
) -> DesktopAgentPairingCompleteOut:
    office_user, _device = await complete_pairing(
        db,
        code=body.code,
        machine_id=body.machine_id,
        label=body.label,
    )
    access, refresh = issue_agent_tokens(office_user)
    await db.commit()
    return DesktopAgentPairingCompleteOut(
        access_token=access,
        refresh_token=refresh,
        org_id=office_user.org_id or "",
        email=office_user.email,
    )


@router.post("/agent/refresh", response_model=DesktopAgentPairingCompleteOut)
async def agent_token_refresh(
    body: DesktopAgentRefreshIn,
    db: AsyncSession = Depends(get_db),
) -> DesktopAgentPairingCompleteOut:
    try:
        payload = decode_token(body.refresh_token.strip(), expected_type="refresh")
    except ValueError as exc:
        raise HTTPException(401, "Недействительный refresh-токен") from exc
    office_user = await db.get(OfficeUser, payload.get("sub"))
    if office_user is None or office_user.deleted_at is not None:
        raise HTTPException(401, "Пользователь не найден")
    access, refresh = issue_agent_tokens(office_user)
    return DesktopAgentPairingCompleteOut(
        access_token=access,
        refresh_token=refresh,
        org_id=office_user.org_id or "",
        email=office_user.email,
    )


@router.post("/agent/heartbeat")
async def agent_heartbeat(
    body: DesktopAgentHeartbeatIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    await touch_device(
        db,
        org_id=auth.org.id,
        user_id=auth.user.id,
        machine_id=body.machine_id,
        label=body.label,
    )
    await db.commit()
    return {"ok": "1"}


@router.post("/agent/next")
async def agent_claim_next(
    body: DesktopAgentClaimIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
):
    """Локальный агент забирает следующую задачу в очереди для этого пользователя."""
    result = await db.execute(
        select(DesktopTask)
        .where(
            DesktopTask.org_id == auth.org.id,
            DesktopTask.created_by_user_id == auth.user.id,
            DesktopTask.status == DesktopTaskStatus.queued.value,
        )
        .options(selectinload(DesktopTask.steps))
        .order_by(DesktopTask.created_at.asc())
        .limit(1)
    )
    task = result.scalar_one_or_none()
    if not task:
        return None
    task.status = DesktopTaskStatus.running.value
    task.machine_id = body.machine_id
    task.updated_at = utcnow()
    await touch_device(
        db,
        org_id=auth.org.id,
        user_id=auth.user.id,
        machine_id=body.machine_id,
    )
    await add_step(
        db,
        task,
        kind="observe",
        title="Агент на ПК подключился",
        detail=f"machine_id={body.machine_id}",
    )
    await db.commit()
    return _out(await _load(db, task.id, auth))


@router.get("/{task_id}", response_model=DesktopTaskOut)
async def get_task(
    task_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopTaskOut:
    return _out(await _load(db, task_id, auth))


@router.post("/{task_id}/human", response_model=DesktopTaskOut)
async def human_continue(
    task_id: str,
    body: DesktopHumanIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopTaskOut:
    task = await _load(db, task_id, auth)
    if task.status != DesktopTaskStatus.waiting_human.value:
        raise HTTPException(400, "Задача не ждёт человека")
    task = await continue_after_human(db, task, body.response)
    return _out(await _load(db, task.id, auth))


@router.post("/{task_id}/cancel", response_model=DesktopTaskOut)
async def cancel_task(
    task_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopTaskOut:
    task = await _load(db, task_id, auth)
    task.status = DesktopTaskStatus.cancelled.value
    task.updated_at = utcnow()
    await add_step(db, task, kind="note", title="Отменено", detail="Отменено сотрудником")
    await db.commit()
    return _out(await _load(db, task.id, auth))


@router.delete("/{task_id}", status_code=204)
async def delete_task(
    task_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> Response:
    task = await _load(db, task_id, auth)
    for step in list(task.steps):
        await db.delete(step)
    await db.delete(task)
    await db.commit()
    return Response(status_code=204)


@router.post("/{task_id}/agent/advise", response_model=DesktopAgentAdviseOut)
async def agent_advise(
    task_id: str,
    body: DesktopAgentAdviseIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopAgentAdviseOut:
    task = await _load(db, task_id, auth)
    if task.created_by_user_id != auth.user.id and not is_admin(auth):
        raise HTTPException(403, "Чужая задача")
    if task.status not in (
        DesktopTaskStatus.running.value,
        DesktopTaskStatus.queued.value,
        DesktopTaskStatus.waiting_human.value,
    ):
        raise HTTPException(400, f"Задача в статусе {task.status}")
    if body.screenshot_note:
        task.last_screenshot_note = body.screenshot_note
        task.updated_at = utcnow()
    # не храним гигантский base64 в last_screenshot_note
    note = body.screenshot_note
    if body.screenshot_jpeg_b64:
        note = (note + " | vision=1").strip(" |")
    advice = await advise_next_action(
        db,
        task,
        screenshot_note=note,
        screen_width=body.screen_width,
        screen_height=body.screen_height,
        screenshot_jpeg_b64=(body.screenshot_jpeg_b64 or "")[:2_500_000],
    )
    return DesktopAgentAdviseOut(**advice)


@router.post("/{task_id}/agent/action", response_model=DesktopTaskOut)
async def agent_report_action(
    task_id: str,
    body: DesktopAgentActionIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> DesktopTaskOut:
    task = await _load(db, task_id, auth)
    if task.created_by_user_id != auth.user.id and not is_admin(auth):
        raise HTTPException(403, "Чужая задача")
    if task.status == DesktopTaskStatus.cancelled.value:
        return _out(task)
    if body.screenshot_note:
        task.last_screenshot_note = body.screenshot_note
    await add_step(
        db,
        task,
        kind=body.kind,
        title=body.title or body.kind,
        detail=body.detail,
        payload={"next_action": body.next_action} if body.next_action else {},
    )
    if body.failed:
        task.status = DesktopTaskStatus.failed.value
        task.error = body.error or body.detail
    elif body.needs_human:
        task.status = DesktopTaskStatus.waiting_human.value
        task.human_prompt = body.human_prompt or body.detail or "Нужно ваше действие на ПК"
    elif body.mark_done:
        task.status = DesktopTaskStatus.done.value
        task.result_summary = body.detail or "Выполнено desktop-агентом"
        await add_step(db, task, kind="result", title="Готово", detail=task.result_summary)
    else:
        # advance plan index when agent completed a plan step
        plan = list(task.plan or [])
        if plan and task.current_step < len(plan) - 1:
            task.current_step += 1
            nxt = plan[task.current_step]
            if nxt.get("needs_human") or nxt.get("action") == "wait_human":
                task.status = DesktopTaskStatus.waiting_human.value
                task.human_prompt = str(nxt.get("detail") or "Нужно ваше действие")
                await add_step(db, task, kind="human", title="Нужен человек", detail=task.human_prompt)
            else:
                task.status = DesktopTaskStatus.running.value
        elif plan and task.current_step >= len(plan) - 1 and body.kind in ("action", "observe"):
            # stay running until mark_done
            task.status = DesktopTaskStatus.running.value
    task.updated_at = utcnow()
    await db.commit()
    return _out(await _load(db, task.id, auth))
