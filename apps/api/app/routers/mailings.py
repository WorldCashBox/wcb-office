"""Mailings module API — lists, CSV import, campaigns, SMTP send."""

from __future__ import annotations

from datetime import UTC, datetime
from secrets import token_urlsafe

from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_modules, require_org_slug, require_roles, require_wcb_org_user
from app.models import MailingCampaign, MailingList, MailingRecipient, MailingSendLog, User
from app.services import audit as audit_svc
from app.services.mailings import (
    parse_recipients_file,
    run_campaign_send,
    sender_status,
    send_test_email,
)
from app.services.mailings import accounts as mail_accounts

router = APIRouter(
    prefix="/mailings",
    tags=["mailings"],
    dependencies=[Depends(require_modules("mailings")), Depends(require_wcb_org_user)],
)

WRITE_ROLES = ("admin", "manager")


class SenderStatusOut(BaseModel):
    configured: bool
    provider: str
    from_email: str = ""
    from_name: str = ""
    host: str = ""
    source: str = ""
    source_label: str = ""
    hint: str = ""
    howto: list[str] = Field(default_factory=list)
    editable: bool = True


class MailAccountOut(BaseModel):
    enabled: bool = False
    preset: str = "mailru"
    from_name: str = ""
    from_email: str = ""
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_security: str = "ssl"
    smtp_user: str = ""
    smtp_password_set: bool = False
    imap_enabled: bool = True
    imap_host: str = ""
    imap_port: int = 993
    imap_security: str = "ssl"
    imap_user: str = ""
    imap_password_set: bool = False
    updated_at: str | None = None
    presets: dict = Field(default_factory=dict)


class MailAccountIn(BaseModel):
    preset: str | None = None
    from_name: str | None = None
    from_email: str | None = None
    smtp_host: str | None = None
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    smtp_security: str | None = None
    smtp_user: str | None = None
    smtp_password: str | None = None
    imap_enabled: bool | None = None
    imap_host: str | None = None
    imap_port: int | None = Field(default=None, ge=1, le=65535)
    imap_security: str | None = None
    imap_user: str | None = None
    imap_password: str | None = None
    enabled: bool | None = True


class MailAccountTestOut(BaseModel):
    ok: bool = True
    smtp_ok: bool = False
    imap_ok: bool | None = None
    imap_skipped: bool = False
    message: str = ""


class ListIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str = ""


class ListOut(BaseModel):
    id: str
    name: str
    description: str = ""
    recipient_count: int = 0
    active_count: int = 0
    unsubscribed_count: int = 0
    created_at: datetime | None = None


class RecipientOut(BaseModel):
    id: str
    email: str
    name: str = ""
    tags: list[str] = Field(default_factory=list)
    source: str = "csv"
    status: str = "active"
    created_at: datetime | None = None


class ImportResultOut(BaseModel):
    added: int
    updated: int
    skipped: int
    skipped_rows: list[dict] = Field(default_factory=list)
    total_in_list: int


class CampaignIn(BaseModel):
    list_id: str
    name: str = Field(min_length=1, max_length=255)
    subject: str = Field(min_length=1, max_length=500)
    body_html: str = ""
    body_text: str = ""
    consent_confirmed: bool = False


class CampaignUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    subject: str | None = Field(default=None, min_length=1, max_length=500)
    body_html: str | None = None
    body_text: str | None = None
    consent_confirmed: bool | None = None
    list_id: str | None = None


class CampaignOut(BaseModel):
    id: str
    list_id: str
    name: str
    subject: str
    body_html: str = ""
    body_text: str = ""
    status: str
    consent_confirmed: bool = False
    stats: dict = Field(default_factory=dict)
    started_at: datetime | None = None
    finished_at: datetime | None = None
    created_at: datetime | None = None


class TestSendIn(BaseModel):
    to_email: EmailStr | None = None


class SendLogOut(BaseModel):
    id: str
    email: str
    status: str
    error: str = ""
    sent_at: datetime | None = None
    created_at: datetime | None = None


async def _list_counts(db: AsyncSession, list_id: str) -> tuple[int, int, int]:
    total = (
        await db.execute(
            select(func.count()).select_from(MailingRecipient).where(MailingRecipient.list_id == list_id)
        )
    ).scalar_one()
    active = (
        await db.execute(
            select(func.count())
            .select_from(MailingRecipient)
            .where(MailingRecipient.list_id == list_id, MailingRecipient.status == "active")
        )
    ).scalar_one()
    unsub = (
        await db.execute(
            select(func.count())
            .select_from(MailingRecipient)
            .where(MailingRecipient.list_id == list_id, MailingRecipient.status == "unsubscribed")
        )
    ).scalar_one()
    return int(total), int(active), int(unsub)


def _list_out(row: MailingList, total: int, active: int, unsub: int) -> ListOut:
    return ListOut(
        id=row.id,
        name=row.name,
        description=row.description or "",
        recipient_count=total,
        active_count=active,
        unsubscribed_count=unsub,
        created_at=row.created_at,
    )


def _campaign_out(row: MailingCampaign) -> CampaignOut:
    return CampaignOut(
        id=row.id,
        list_id=row.list_id,
        name=row.name,
        subject=row.subject,
        body_html=row.body_html or "",
        body_text=row.body_text or "",
        status=row.status,
        consent_confirmed=bool(row.consent_confirmed),
        stats=row.stats if isinstance(row.stats, dict) else {},
        started_at=row.started_at,
        finished_at=row.finished_at,
        created_at=row.created_at,
    )


@router.get("/sender", response_model=SenderStatusOut)
async def get_sender(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SenderStatusOut:
    data = await sender_status(db, require_org_slug(user))
    return SenderStatusOut(**data)


@router.get("/sender/config", response_model=MailAccountOut)
async def get_sender_config(
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> MailAccountOut:
    raw = await mail_accounts.get_raw_account(db, require_org_slug(user))
    return MailAccountOut(**mail_accounts.account_to_public(raw))


@router.put("/sender/config", response_model=MailAccountOut)
async def put_sender_config(
    payload: MailAccountIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> MailAccountOut:
    try:
        public = await mail_accounts.put_account(
            db,
            payload.model_dump(exclude_unset=True),
            org_id=require_org_slug(user),
            actor_id=user.id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.sender_save",
        entity_type="mail_account",
        entity_id=user.org_id,
        meta={"from_email": public.get("from_email"), "smtp_host": public.get("smtp_host")},
    )
    await db.commit()
    return MailAccountOut(**public)


@router.post("/sender/test", response_model=MailAccountTestOut)
async def test_sender_config(
    payload: MailAccountIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> MailAccountTestOut:
    current = await mail_accounts.get_raw_account(db, require_org_slug(user))
    try:
        result = await mail_accounts.test_account_payload(
            payload.model_dump(exclude_unset=True),
            current,
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Проверка не прошла: {exc}") from exc
    msg = "SMTP ок"
    if result.get("imap_ok"):
        msg = "SMTP и IMAP ок"
    elif result.get("imap_skipped"):
        msg = "SMTP ок (IMAP пропущен)"
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.sender_test",
        entity_type="mail_account",
        entity_id=user.org_id,
        meta=result,
    )
    await db.commit()
    return MailAccountTestOut(ok=True, message=msg, **result)


@router.delete("/sender/config", status_code=status.HTTP_204_NO_CONTENT)
async def delete_sender_config(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await mail_accounts.clear_account(db, org_id=require_org_slug(user), actor_id=user.id)
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.sender_clear",
        entity_type="mail_account",
        entity_id=user.org_id,
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/lists", response_model=list[ListOut])
async def list_lists(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ListOut]:
    rows = (
        await db.execute(
            select(MailingList)
            .where(MailingList.org_id == user.org_id, MailingList.deleted_at.is_(None))
            .order_by(MailingList.created_at.desc())
        )
    ).scalars().all()
    out: list[ListOut] = []
    for row in rows:
        total, active, unsub = await _list_counts(db, row.id)
        out.append(_list_out(row, total, active, unsub))
    return out


@router.post("/lists", response_model=ListOut, status_code=status.HTTP_201_CREATED)
async def create_list(
    payload: ListIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> ListOut:
    row = MailingList(
        org_id=user.org_id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        created_by=user.id,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.list_create",
        entity_type="mailing_list",
        entity_id=row.id,
        meta={"name": row.name},
    )
    await db.commit()
    return _list_out(row, 0, 0, 0)


@router.get("/lists/{list_id}/recipients", response_model=list[RecipientOut])
async def list_recipients(
    list_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(default=200, ge=1, le=2000),
) -> list[RecipientOut]:
    mailing_list = await db.get(MailingList, list_id)
    if not mailing_list or mailing_list.org_id != user.org_id or mailing_list.deleted_at:
        raise HTTPException(status_code=404, detail="List not found")
    rows = (
        await db.execute(
            select(MailingRecipient)
            .where(MailingRecipient.list_id == list_id)
            .order_by(MailingRecipient.created_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    return [
        RecipientOut(
            id=r.id,
            email=r.email,
            name=r.name or "",
            tags=list(r.tags or []),
            source=r.source,
            status=r.status,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post("/lists/{list_id}/import", response_model=ImportResultOut)
async def import_csv(
    list_id: str,
    file: UploadFile = File(...),
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> ImportResultOut:
    mailing_list = await db.get(MailingList, list_id)
    if not mailing_list or mailing_list.org_id != user.org_id or mailing_list.deleted_at:
        raise HTTPException(status_code=404, detail="List not found")

    raw = await file.read()
    if len(raw) > 8_000_000:
        raise HTTPException(status_code=400, detail="Файл слишком большой (макс. 8 МБ)")
    try:
        parsed = parse_recipients_file(file.filename or "list.csv", raw)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    added = 0
    updated = 0
    for item in parsed["recipients"]:
        existing = (
            await db.execute(
                select(MailingRecipient).where(
                    MailingRecipient.list_id == list_id,
                    MailingRecipient.email == item["email"],
                )
            )
        ).scalar_one_or_none()
        if existing:
            existing.name = item.get("name") or existing.name
            if item.get("tags"):
                existing.tags = item["tags"]
            if existing.status == "unsubscribed":
                pass
            updated += 1
            continue
        db.add(
            MailingRecipient(
                list_id=list_id,
                email=item["email"],
                name=item.get("name") or "",
                tags=item.get("tags") or [],
                source=item.get("source") or "csv",
                status="active",
                unsubscribe_token=token_urlsafe(24),
            )
        )
        added += 1

    await db.commit()
    total, _, _ = await _list_counts(db, list_id)
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.list_import",
        entity_type="mailing_list",
        entity_id=list_id,
        meta={"added": added, "updated": updated, "skipped": len(parsed["skipped"])},
    )
    await db.commit()
    return ImportResultOut(
        added=added,
        updated=updated,
        skipped=len(parsed["skipped"]),
        skipped_rows=parsed["skipped"][:50],
        total_in_list=total,
    )


@router.get("/campaigns", response_model=list[CampaignOut])
async def list_campaigns(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[CampaignOut]:
    rows = (
        await db.execute(
            select(MailingCampaign)
            .where(MailingCampaign.org_id == user.org_id)
            .order_by(MailingCampaign.created_at.desc())
            .limit(100)
        )
    ).scalars().all()
    return [_campaign_out(r) for r in rows]


@router.post("/campaigns", response_model=CampaignOut, status_code=status.HTTP_201_CREATED)
async def create_campaign(
    payload: CampaignIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> CampaignOut:
    mailing_list = await db.get(MailingList, payload.list_id)
    if not mailing_list or mailing_list.org_id != user.org_id or mailing_list.deleted_at:
        raise HTTPException(status_code=404, detail="List not found")
    if not payload.body_html.strip() and not payload.body_text.strip():
        raise HTTPException(status_code=400, detail="body_html or body_text required")

    row = MailingCampaign(
        org_id=user.org_id,
        list_id=payload.list_id,
        name=payload.name.strip(),
        subject=payload.subject.strip(),
        body_html=payload.body_html,
        body_text=payload.body_text,
        consent_confirmed=bool(payload.consent_confirmed),
        status="draft",
        created_by=user.id,
        stats={},
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.campaign_create",
        entity_type="mailing_campaign",
        entity_id=row.id,
        meta={"name": row.name, "list_id": row.list_id},
    )
    await db.commit()
    return _campaign_out(row)


@router.get("/campaigns/{campaign_id}", response_model=CampaignOut)
async def get_campaign(
    campaign_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CampaignOut:
    row = await db.get(MailingCampaign, campaign_id)
    if not row or row.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Campaign not found")
    return _campaign_out(row)


@router.patch("/campaigns/{campaign_id}", response_model=CampaignOut)
async def update_campaign(
    campaign_id: str,
    payload: CampaignUpdateIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> CampaignOut:
    row = await db.get(MailingCampaign, campaign_id)
    if not row or row.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if row.status == "sending":
        raise HTTPException(status_code=400, detail="Cannot edit campaign while sending")
    if payload.list_id is not None:
        mailing_list = await db.get(MailingList, payload.list_id)
        if not mailing_list or mailing_list.org_id != user.org_id or mailing_list.deleted_at:
            raise HTTPException(status_code=404, detail="List not found")
        row.list_id = payload.list_id
    if payload.name is not None:
        row.name = payload.name.strip()
    if payload.subject is not None:
        row.subject = payload.subject.strip()
    if payload.body_html is not None:
        row.body_html = payload.body_html
    if payload.body_text is not None:
        row.body_text = payload.body_text
    if payload.consent_confirmed is not None:
        row.consent_confirmed = payload.consent_confirmed
    if row.status in ("sent", "failed"):
        row.status = "draft"
        row.started_at = None
        row.finished_at = None
    await db.commit()
    await db.refresh(row)
    return _campaign_out(row)


@router.post("/campaigns/{campaign_id}/test")
async def test_campaign(
    campaign_id: str,
    payload: TestSendIn,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(MailingCampaign, campaign_id)
    if not row or row.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Campaign not found")
    to_email = (payload.to_email or user.email).strip().lower()
    try:
        await send_test_email(campaign=row, to_email=to_email, to_name=user.name, db=db)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=502, detail=f"SMTP error: {exc}") from exc
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.campaign_test",
        entity_type="mailing_campaign",
        entity_id=row.id,
        meta={"to": to_email},
    )
    await db.commit()
    return {"ok": True, "to": to_email}


@router.post("/campaigns/{campaign_id}/send", response_model=CampaignOut)
async def send_campaign(
    campaign_id: str,
    background: BackgroundTasks,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> CampaignOut:
    row = await db.get(MailingCampaign, campaign_id)
    if not row or row.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Campaign not found")
    if row.status == "sending":
        raise HTTPException(status_code=400, detail="Already sending")
    if not row.consent_confirmed:
        raise HTTPException(status_code=400, detail="Confirm consent (ФЗ-38) before send")
    if not row.body_html.strip() and not row.body_text.strip():
        raise HTTPException(status_code=400, detail="Empty body")

    active = (
        await db.execute(
            select(func.count())
            .select_from(MailingRecipient)
            .where(MailingRecipient.list_id == row.list_id, MailingRecipient.status == "active")
        )
    ).scalar_one()
    if int(active) == 0:
        raise HTTPException(status_code=400, detail="List has no active recipients")

    row.status = "sending"
    row.started_at = datetime.now(UTC)
    row.finished_at = None
    row.stats = {"total": int(active), "sent": 0, "errors": 0, "skipped": 0}
    await db.commit()
    await db.refresh(row)

    background.add_task(run_campaign_send, row.id)
    await audit_svc.record(
        db,
        org_id=user.org_id,
        actor_id=user.id,
        action="mailing.campaign_send",
        entity_type="mailing_campaign",
        entity_id=row.id,
        meta={"recipients": int(active)},
    )
    await db.commit()
    return _campaign_out(row)


@router.get("/campaigns/{campaign_id}/log", response_model=list[SendLogOut])
async def campaign_log(
    campaign_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(default=500, ge=1, le=5000),
) -> list[SendLogOut]:
    row = await db.get(MailingCampaign, campaign_id)
    if not row or row.org_id != user.org_id:
        raise HTTPException(status_code=404, detail="Campaign not found")
    logs = (
        await db.execute(
            select(MailingSendLog)
            .where(MailingSendLog.campaign_id == campaign_id)
            .order_by(MailingSendLog.created_at.desc())
            .limit(limit)
        )
    ).scalars().all()
    return [
        SendLogOut(
            id=l.id,
            email=l.email,
            status=l.status,
            error=l.error or "",
            sent_at=l.sent_at,
            created_at=l.created_at,
        )
        for l in logs
    ]


# Public unsubscribe — no module dependency / no auth
public_router = APIRouter(prefix="/mailings", tags=["mailings"])


@public_router.get("/unsubscribe", response_class=HTMLResponse)
async def unsubscribe(
    token: str = Query(...),
    db: AsyncSession = Depends(get_db),
) -> HTMLResponse:
    if token == "test":
        return HTMLResponse(
            "<!doctype html><meta charset=utf-8><title>Тест</title>"
            "<body style='font-family:sans-serif;padding:2rem'>"
            "<h1>Тестовая ссылка</h1><p>Это превью отписки из тестового письма.</p></body>"
        )
    row = (
        await db.execute(select(MailingRecipient).where(MailingRecipient.unsubscribe_token == token))
    ).scalar_one_or_none()
    if not row:
        return HTMLResponse(
            "<!doctype html><meta charset=utf-8><title>Не найдено</title>"
            "<body style='font-family:sans-serif;padding:2rem'>"
            "<h1>Ссылка недействительна</h1></body>",
            status_code=404,
        )
    if row.status != "unsubscribed":
        row.status = "unsubscribed"
        row.unsubscribed_at = datetime.now(UTC)
        await db.commit()
    return HTMLResponse(
        "<!doctype html><meta charset=utf-8><title>Отписка</title>"
        "<body style='font-family:sans-serif;padding:2rem'>"
        "<h1>Вы отписаны</h1>"
        f"<p>Адрес <strong>{row.email}</strong> больше не будет получать эти рассылки.</p>"
        "</body>"
    )
