from typing import Any

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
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
from app.services import notify_client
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


# ---- delivery channels (Telegram, agents) live in the Notify service ------------


async def _notify(method: str, user: User, tail: str, payload: dict | None = None) -> Any:
    """Call Notify on behalf of the session user; translate its failures for the UI."""
    if not notify_client.configured():
        raise HTTPException(status_code=503, detail="Notify is not configured")
    path = notify_client.user_path(require_org_slug(user), user.email, tail)
    try:
        return await notify_client.request(method, path, payload)
    except httpx.HTTPStatusError as exc:
        detail = "Notify error"
        try:
            detail = exc.response.json().get("detail", detail)
        except ValueError:
            pass
        raise HTTPException(status_code=exc.response.status_code, detail=detail) from None
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Notify is unavailable") from None


@router.get("/channels")
async def get_channels(user: User = Depends(get_current_user)) -> dict[str, Any]:
    if not notify_client.configured():
        return {"telegram": {"available": False, "linked": False, "enabled": False}}
    return await _notify("GET", user, "/channels")


@router.put("/channels/telegram")
async def put_telegram(patch: dict[str, Any], user: User = Depends(get_current_user)) -> Any:
    allowed = {k: patch[k] for k in ("enabled", "min_priority") if k in patch}
    return await _notify("PUT", user, "/channels/telegram", allowed)


@router.delete("/channels/telegram")
async def delete_telegram(user: User = Depends(get_current_user)) -> Any:
    return await _notify("DELETE", user, "/channels/telegram")


@router.post("/telegram/link")
async def telegram_link(user: User = Depends(get_current_user)) -> Any:
    return await _notify("POST", user, "/telegram/link-code")


@router.get("/telegram/claim/{code}")
async def telegram_claim_preview(code: str, user: User = Depends(get_current_user)) -> Any:
    return await _notify("GET", user, f"/telegram/claim/{code}")


@router.post("/telegram/claim/{code}")
async def telegram_claim(code: str, user: User = Depends(get_current_user)) -> Any:
    return await _notify("POST", user, f"/telegram/claim/{code}")


@router.get("/agent-tokens")
async def list_agent_tokens(user: User = Depends(get_current_user)) -> Any:
    if not notify_client.configured():
        return []
    return await _notify("GET", user, "/agent-tokens")


@router.post("/agent-tokens", status_code=status.HTTP_201_CREATED)
async def create_agent_token(payload: dict[str, Any], user: User = Depends(get_current_user)) -> Any:
    allowed = {k: payload[k] for k in ("name", "min_priority", "kinds", "webhook_url") if k in payload}
    return await _notify("POST", user, "/agent-tokens", allowed)


@router.delete("/agent-tokens/{token_id}")
async def revoke_agent_token(token_id: str, user: User = Depends(get_current_user)) -> Any:
    return await _notify("DELETE", user, f"/agent-tokens/{token_id}")


@router.get("/agent/inbox")
async def agent_inbox(
    after: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    authorization: str | None = Header(default=None),
) -> Any:
    """Agents read their stream here; Office relays to the private Notify service.

    Auth is the agent token itself (created in the profile), not an Office session.
    """
    if not notify_client.configured():
        raise HTTPException(status_code=503, detail="Notify is not configured")
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing token")
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            resp = await client.get(
                settings.notify_url.rstrip("/") + "/v1/agent/inbox",
                params={"after": after, "limit": limit},
                headers={"Authorization": authorization},
            )
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="Notify is unavailable") from None
    if resp.status_code != 200:
        raise HTTPException(status_code=resp.status_code, detail="Invalid token")
    return resp.json()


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
