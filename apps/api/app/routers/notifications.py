from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug, require_roles
from app.models import User
from app.schemas import (
    NotificationCreateIn,
    NotificationMarkAllOut,
    NotificationOut,
    NotificationUnreadOut,
)
from app.services import notification_prefs as prefs_svc
from app.services import notifications as notif_svc

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=list[NotificationOut])
async def list_notifications(
    limit: int = Query(30, ge=1, le=100),
    unread_only: bool = False,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[NotificationOut]:
    rows = await notif_svc.list_for_user(db, user.id, require_org_slug(user), limit=limit, unread_only=unread_only)
    return [NotificationOut(**notif_svc.to_out(r)) for r in rows]


@router.get("/preferences")
async def get_preferences(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await prefs_svc.get_prefs(db, user.id, require_org_slug(user))


@router.put("/preferences")
async def put_preferences(
    patch: dict[str, Any],
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    prefs = await prefs_svc.put_prefs(db, user.id, require_org_slug(user), patch)
    await db.commit()
    return prefs


@router.get("/unread-count", response_model=NotificationUnreadOut)
async def get_unread_count(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationUnreadOut:
    count = await notif_svc.unread_count(db, user.id, require_org_slug(user))
    return NotificationUnreadOut(count=count)


@router.post("/read-all", response_model=NotificationMarkAllOut)
async def read_all_notifications(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationMarkAllOut:
    marked = await notif_svc.mark_all_read(db, user.id, require_org_slug(user))
    await db.commit()
    return NotificationMarkAllOut(marked=marked)


@router.post("/{notification_id}/read", response_model=NotificationOut)
async def read_notification(
    notification_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationOut:
    row = await notif_svc.mark_read(db, user.id, require_org_slug(user), notification_id)
    if not row:
        raise HTTPException(status_code=404, detail="Not found")
    await db.commit()
    return NotificationOut(**notif_svc.to_out(row))


@router.post("", response_model=NotificationOut, status_code=status.HTTP_201_CREATED)
async def create_notification(
    payload: NotificationCreateIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> NotificationOut:
    org_id = require_org_slug(user)
    target_id = payload.user_id or user.id
    if payload.user_id:
        target = (
            await db.execute(
                select(User).where(
                    User.id == payload.user_id,
                    User.deleted_at.is_(None),
                    User.org_id == org_id,
                )
            )
        ).scalar_one_or_none()
        if target is None:
            raise HTTPException(status_code=404, detail="Not found")
        target_id = target.id
    if payload.priority not in ("low", "normal", "high"):
        raise HTTPException(status_code=400, detail="priority must be low|normal|high")
    row, _created = await notif_svc.create(
        db,
        user_id=target_id,
        body=payload.body,
        title=payload.title,
        priority=payload.priority,
        source=payload.source or "system",
        tags=payload.tags,
        channels=payload.channels,
        org_id=org_id,
        entity_namespace=payload.entity_namespace,
        entity_type=payload.entity_type,
        entity_id=payload.entity_id,
        entity_url=payload.entity_url,
        idempotency_key=payload.idempotency_key,
    )
    await db.commit()
    await db.refresh(row)
    return NotificationOut(**notif_svc.to_out(row))
