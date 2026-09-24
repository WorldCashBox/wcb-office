from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import require_org_slug, require_roles
from app.models import AuditEvent, User
from app.schemas import AuditEventOut

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("", response_model=list[AuditEventOut])
async def list_audit_events(
    action: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    actor_id: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    current: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> list[AuditEventOut]:
    org_id = require_org_slug(current)
    stmt = (
        select(AuditEvent)
        .where(AuditEvent.org_id == org_id)
        .order_by(AuditEvent.created_at.desc())
        .limit(limit)
    )
    if action:
        stmt = stmt.where(AuditEvent.action == action)
    if entity_type:
        stmt = stmt.where(AuditEvent.entity_type == entity_type)
    if entity_id:
        stmt = stmt.where(AuditEvent.entity_id == entity_id)
    if actor_id:
        stmt = stmt.where(AuditEvent.actor_id == actor_id)
    rows = list((await db.execute(stmt)).scalars().all())

    actor_ids = {r.actor_id for r in rows if r.actor_id}
    actors: dict[str, User] = {}
    if actor_ids:
        found = (await db.execute(select(User).where(User.id.in_(actor_ids)))).scalars().all()
        actors = {u.id: u for u in found}

    out: list[AuditEventOut] = []
    for r in rows:
        actor = actors.get(r.actor_id) if r.actor_id else None
        item = AuditEventOut.model_validate(r)
        if actor:
            item.actor_name = actor.name
            item.actor_email = actor.email
        out.append(item)
    return out
