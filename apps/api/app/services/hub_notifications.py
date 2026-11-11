"""Hub emits facts; Office selects currently authorized subscribers and uses Notify."""
import hashlib
import hmac
import json
import time
from types import SimpleNamespace
from typing import Literal
from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from app.config import settings
from app.models import User, NotificationPreference
from app.services import notification_prefs, notifications
from app.tenant import resolve_tenant_context


class HubEvent(BaseModel):
    org_id: str = Field(min_length=1,max_length=100)
    kind: Literal['hub.connection_failed','hub.connection_recovered',
                  'hub.service_degraded','hub.service_recovered']
    body: str = Field(min_length=1,max_length=4000)
    title: str = Field(max_length=255)
    priority: Literal['normal','high']
    entity_url: str = Field(max_length=500)
    idempotency_key: str = Field(min_length=1,max_length=150)


async def receive_hub_event(request, db):
    raw = await request.body()
    timestamp = request.headers.get('X-Notify-Timestamp','')
    try:
        valid_time = abs(time.time()-int(timestamp)) <= 300
    except ValueError:
        valid_time = False
    secret = settings.hub_events_secret
    expected = hmac.new(secret.encode(), f'{timestamp}.POST.{request.url.path}.'.encode()+raw, hashlib.sha256).hexdigest()
    if not secret or not valid_time or request.headers.get('X-Notify-Producer') != 'hub' or not hmac.compare_digest(expected,request.headers.get('X-Notify-Signature','')):
        raise HTTPException(401,'Invalid Hub signature')
    try:
        event = HubEvent.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422,'Invalid Hub event') from None
    await deliver_to_subscribers(db,event)
    await db.commit()
    return {'accepted':True}


async def deliver_to_subscribers(db,event):
    users = (await db.execute(select(User).join(NotificationPreference, NotificationPreference.user_id == User.id).where(
        NotificationPreference.org_id == event.org_id, User.deleted_at.is_(None),
    ))).scalars().all()
    for user in users:
        preference = 'hub_service' if event.kind.startswith('hub.service_') else 'hub_connections'
        if not await notification_prefs.kind_config(db,user.id,event.org_id,preference):
            continue
        context = await resolve_tenant_context(db,SimpleNamespace(id=user.id,org_id=event.org_id))
        if not context.organization or context.organization.status != 'active' or not context.membership or 'content' not in context.modules:
            continue
        await notifications.create(db,user_id=user.id,org_id=event.org_id,
            body=event.body,title=event.title,priority=event.priority,source='hub',
            entity_namespace='hub',entity_type='service' if preference == 'hub_service' else 'connection',entity_url=event.entity_url,
            idempotency_key=f'{event.idempotency_key}:{user.id}',kind=event.kind)
