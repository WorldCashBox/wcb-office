"""Partner leads settings + bot API (Bitrix marketplace claimer)."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import assert_wcb_org, get_current_user, require_roles
from app.models import User
from app.services import audit as audit_svc
from app.services import notifications as notif_svc
from app.services import partner_leads as pl_svc

router = APIRouter(prefix="/partner-leads", tags=["partner-leads"])


class PartnerLeadsSettingsIn(BaseModel):
    enabled: bool | None = None
    dry_run: bool | None = None
    poll_interval_sec: int | None = Field(default=None, ge=2, le=120)
    daily_limit: int | None = Field(default=None, ge=0, le=20)
    app_url: str | None = None
    cities: list[str] | None = None
    bitrix_assignee_id: int | None = None
    deal_category_id: int | None = None
    notify_user_emails: list[str] | None = None
    session_alert_emails: list[str] | None = None
    create_deal_if_missing: bool | None = None


class PartnerLeadsSettingsOut(BaseModel):
    enabled: bool
    dry_run: bool
    poll_interval_sec: int
    daily_limit: int = 1
    app_url: str
    cities: list[str]
    bitrix_assignee_id: int
    deal_category_id: int
    notify_user_emails: list[str]
    session_alert_emails: list[str]
    create_deal_if_missing: bool


class PartnerLeadsStatusIn(BaseModel):
    ok: bool | None = None
    session_ok: bool | None = None
    enabled: bool | None = None
    dry_run: bool | None = None
    last_poll_at: str | None = None
    last_claim_at: str | None = None
    message: str | None = None
    last_error: str | None = None
    claims_today: int | None = None


class PartnerLeadsStatusOut(BaseModel):
    ok: bool = False
    session_ok: bool = False
    enabled: bool = False
    dry_run: bool = True
    last_poll_at: str | None = None
    last_claim_at: str | None = None
    message: str | None = None
    last_error: str | None = None
    claims_today: int | None = None
    updated_at: str | None = None


class PartnerLeadEventIn(BaseModel):
    external_id: str
    city: str = ""
    title: str = ""
    company: str = ""
    status: str
    dry_run: bool = False
    deal_id: str | None = None
    deal_url: str | None = None
    detail: dict = Field(default_factory=dict)
    notify: bool = True


class PartnerLeadEventOut(BaseModel):
    id: str
    external_id: str
    city: str = ""
    title: str = ""
    company: str = ""
    status: str
    dry_run: bool = False
    deal_id: str | None = None
    deal_url: str | None = None
    detail: dict = Field(default_factory=dict)
    created_at: datetime | None = None


class PartnerLeadsNotifyIn(BaseModel):
    title: str
    body: str
    priority: str = "high"
    emails: list[str] | None = None
    entity_url: str | None = None
    entity_id: str | None = None
    idempotency_key: str | None = None
    tags: list[str] = Field(default_factory=list)


@router.get("/settings", response_model=PartnerLeadsSettingsOut)
async def get_settings(
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> PartnerLeadsSettingsOut:
    data = await pl_svc.get_settings(db, assert_wcb_org(user))
    return PartnerLeadsSettingsOut(**data)


@router.put("/settings", response_model=PartnerLeadsSettingsOut)
async def put_settings(
    payload: PartnerLeadsSettingsIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> PartnerLeadsSettingsOut:
    patch = payload.model_dump(exclude_none=True)
    data = await pl_svc.put_settings(db, patch, org_id=assert_wcb_org(user), actor_id=user.id)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="partner_leads_settings",
        entity_id=pl_svc.SETTING_KEY,
        meta={"keys": list(patch.keys())},
    )
    await db.commit()
    return PartnerLeadsSettingsOut(**data)


@router.get("/status", response_model=PartnerLeadsStatusOut)
async def get_status(
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> PartnerLeadsStatusOut:
    data = await pl_svc.get_status(db, assert_wcb_org(user))
    return PartnerLeadsStatusOut(**{k: data.get(k) for k in PartnerLeadsStatusOut.model_fields})


@router.put("/status", response_model=PartnerLeadsStatusOut)
async def put_status(
    payload: PartnerLeadsStatusIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> PartnerLeadsStatusOut:
    data = await pl_svc.put_status(
        db, payload.model_dump(exclude_none=True), org_id=assert_wcb_org(user)
    )
    await db.commit()
    return PartnerLeadsStatusOut(**{k: data.get(k) for k in PartnerLeadsStatusOut.model_fields})


@router.get("/events", response_model=list[PartnerLeadEventOut])
async def list_events(
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> list[PartnerLeadEventOut]:
    rows = await pl_svc.list_events(db, org_id=assert_wcb_org(user), limit=limit)
    return [PartnerLeadEventOut(**pl_svc.event_to_out(r)) for r in rows]


@router.delete("/events")
async def clear_events(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    deleted = await pl_svc.clear_events(db, org_id=assert_wcb_org(user))
    await pl_svc.put_status(
        db,
        {"claims_today": 0, "message": "история очищена", "last_claim_at": None},
        org_id=assert_wcb_org(user),
    )
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="partner_lead_events",
        meta={"deleted": deleted},
    )
    await db.commit()
    return {"ok": True, "deleted": deleted}


@router.post("/events", response_model=PartnerLeadEventOut, status_code=status.HTTP_201_CREATED)
async def create_event(
    payload: PartnerLeadEventIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> PartnerLeadEventOut:
    org_id = assert_wcb_org(user)
    if payload.status not in ("matched", "claimed", "dry_run", "skipped", "error", "session_lost"):
        raise HTTPException(status_code=400, detail="invalid status")
    row = await pl_svc.add_event(
        db,
        org_id=org_id,
        external_id=payload.external_id,
        city=payload.city,
        title=payload.title,
        company=payload.company,
        status=payload.status,
        dry_run=payload.dry_run,
        deal_id=payload.deal_id,
        deal_url=payload.deal_url,
        detail=payload.detail,
    )
    if payload.notify and payload.status in ("claimed", "dry_run", "session_lost", "error"):
        settings = await pl_svc.get_settings(db, org_id)
        emails = (
            settings["session_alert_emails"]
            if payload.status == "session_lost"
            else settings["notify_user_emails"]
        )
        targets = await pl_svc.resolve_users_by_emails(db, emails, org_id)
        title = {
            "claimed": "Взяли партнёрскую заявку",
            "dry_run": "Dry-run: взяли бы заявку",
            "session_lost": "Бот партнёрских заявок: нужна сессия",
            "error": "Ошибка бота партнёрских заявок",
        }.get(payload.status, "Партнёрская заявка")
        body_parts = [
            payload.title or payload.company or payload.external_id,
            f"Город: {payload.city}" if payload.city else "",
            f"Статус: {payload.status}",
        ]
        body = "\n".join(p for p in body_parts if p)
        for target in targets:
            await notif_svc.create(
                db,
                user_id=target.id,
                title=title,
                body=body,
                priority="high" if payload.status in ("claimed", "session_lost") else "normal",
                source="bitrix-partner-leads",
                tags=["partner-leads", payload.status],
                channels=["web"],
                org_id=org_id,
                entity_namespace="bitrix",
                entity_type="deal" if payload.deal_id else "partner_lead",
                entity_id=payload.deal_id or payload.external_id,
                entity_url=payload.deal_url,
                idempotency_key=f"partner-lead:{payload.status}:{payload.external_id}:{target.id}",
            )
    await db.commit()
    await db.refresh(row)
    return PartnerLeadEventOut(**pl_svc.event_to_out(row))


@router.post("/notify")
async def notify_users(
    payload: PartnerLeadsNotifyIn,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org_id = assert_wcb_org(user)
    settings = await pl_svc.get_settings(db, org_id)
    emails = payload.emails or settings["notify_user_emails"]
    targets = await pl_svc.resolve_users_by_emails(db, emails, org_id)
    if not targets:
        raise HTTPException(status_code=404, detail="no matching users for emails")
    created = 0
    for target in targets:
        key = None
        if payload.idempotency_key:
            key = f"{payload.idempotency_key}:{target.id}"
        _, was = await notif_svc.create(
            db,
            user_id=target.id,
            title=payload.title,
            body=payload.body,
            priority=payload.priority if payload.priority in ("low", "normal", "high") else "normal",
            source="bitrix-partner-leads",
            tags=payload.tags or ["partner-leads"],
            channels=["web"],
            org_id=org_id,
            entity_namespace="bitrix",
            entity_type="deal" if payload.entity_id else None,
            entity_id=payload.entity_id,
            entity_url=payload.entity_url,
            idempotency_key=key,
        )
        if was:
            created += 1
    await db.commit()
    return {"ok": True, "notified": created, "targets": [t.email for t in targets]}


@router.get("/defaults", response_model=PartnerLeadsSettingsOut)
async def get_defaults(user: User = Depends(require_roles("admin"))) -> PartnerLeadsSettingsOut:
    assert_wcb_org(user)
    return PartnerLeadsSettingsOut(**pl_svc.DEFAULT_SETTINGS)
