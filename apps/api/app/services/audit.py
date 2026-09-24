"""Append-only audit trail for Office mutations and sensitive reads."""

from __future__ import annotations

from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditEvent, User

_SENSITIVE_META_KEYS = frozenset(
    {
        "password",
        "secret",
        "token",
        "access_token",
        "refresh_token",
        "secret_encrypted",
        "temporary_password",
    }
)


def client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    if request.client:
        return (request.client.host or "")[:64] or None
    return None


def _sanitize_meta(meta: dict[str, Any] | None) -> dict[str, Any]:
    if not meta:
        return {}
    out: dict[str, Any] = {}
    for key, value in meta.items():
        if key.lower() in _SENSITIVE_META_KEYS:
            out[key] = True
        elif isinstance(value, dict):
            out[key] = _sanitize_meta(value)
        else:
            out[key] = value
    return out


async def record(
    db: AsyncSession,
    *,
    action: str,
    actor: User | None = None,
    actor_id: str | None = None,
    org_id: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    meta: dict[str, Any] | None = None,
    ip: str | None = None,
    request: Request | None = None,
) -> AuditEvent:
    """Add an audit row to the current session (caller commits)."""
    resolved_actor = actor_id or (actor.id if actor else None)
    # Prefer explicit org_id; else actor.org_id. Never invent "wcb".
    if org_id is not None and str(org_id).strip():
        resolved_org = str(org_id).strip()
    elif actor is not None and (actor.org_id or "").strip():
        resolved_org = (actor.org_id or "").strip()
    else:
        resolved_org = ""
    event = AuditEvent(
        org_id=resolved_org,
        actor_id=resolved_actor,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        meta=_sanitize_meta(meta),
        ip=ip if ip is not None else client_ip(request),
    )
    db.add(event)
    await db.flush()
    return event
