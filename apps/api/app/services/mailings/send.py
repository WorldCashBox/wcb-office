"""Campaign send orchestration."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime

from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.models import MailingCampaign, MailingRecipient, MailingSendLog
from app.services.mailings.provider import get_email_provider, resolve_smtp_credentials
from app.services.mailings.render import render_body, unsubscribe_footer_html, unsubscribe_footer_text

log = logging.getLogger("office.mailings")


def _unsubscribe_url(token: str) -> str:
    base = settings.public_url.rstrip("/")
    return f"{base}/api/v1/mailings/unsubscribe?token={token}"


async def send_test_email(
    *,
    campaign: MailingCampaign,
    to_email: str,
    to_name: str = "",
    db=None,
) -> None:
    creds = None
    if db is not None:
        creds = await resolve_smtp_credentials(db, campaign.org_id or "wcb")
    provider = get_email_provider(creds)
    subject = render_body(campaign.subject, name=to_name or "Тест", email=to_email)
    html = render_body(campaign.body_html, name=to_name or "Тест", email=to_email)
    text = render_body(campaign.body_text, name=to_name or "Тест", email=to_email)
    if not text and html:
        text = re_html_to_text(html)
    demo_unsub = _unsubscribe_url("test")
    if html:
        html = html + unsubscribe_footer_html(demo_unsub)
    text = (text or "") + unsubscribe_footer_text(demo_unsub)
    await provider.send(to=to_email, subject=f"[тест] {subject}", html=html, text=text)


def re_html_to_text(html: str) -> str:
    import re

    text = re.sub(r"<br\s*/?>", "\n", html, flags=re.I)
    text = re.sub(r"</p>", "\n\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    return text.strip()


async def run_campaign_send(campaign_id: str) -> None:
    """Background worker: send to all active recipients with delay."""
    delay = max(0.5, float(settings.mail_send_delay_sec or 2.5))
    async with SessionLocal() as db:
        campaign = await db.get(MailingCampaign, campaign_id)
        if not campaign:
            return
        if campaign.status not in ("sending",):
            return

        result = await db.execute(
            select(MailingRecipient).where(
                MailingRecipient.list_id == campaign.list_id,
                MailingRecipient.status == "active",
            )
        )
        recipients = list(result.scalars().all())
        creds = await resolve_smtp_credentials(db, campaign.org_id or "wcb")
        provider = get_email_provider(creds)
        sent = 0
        errors = 0
        skipped = 0

        for recipient in recipients:
            existing = (
                await db.execute(
                    select(MailingSendLog).where(
                        MailingSendLog.campaign_id == campaign.id,
                        MailingSendLog.email == recipient.email,
                    )
                )
            ).scalar_one_or_none()
            if existing and existing.status == "sent":
                skipped += 1
                continue

            log_row = existing or MailingSendLog(
                campaign_id=campaign.id,
                recipient_id=recipient.id,
                email=recipient.email,
                status="pending",
            )
            if not existing:
                db.add(log_row)
                await db.flush()

            try:
                subject = render_body(campaign.subject, name=recipient.name, email=recipient.email)
                html = render_body(campaign.body_html, name=recipient.name, email=recipient.email)
                text = render_body(campaign.body_text, name=recipient.name, email=recipient.email)
                if not text and html:
                    text = re_html_to_text(html)
                unsub = _unsubscribe_url(recipient.unsubscribe_token)
                if html:
                    html = html + unsubscribe_footer_html(unsub)
                text = (text or "") + unsubscribe_footer_text(unsub)
                await provider.send(to=recipient.email, subject=subject, html=html, text=text)
                log_row.status = "sent"
                log_row.error = ""
                log_row.sent_at = datetime.now(UTC)
                sent += 1
            except Exception as exc:  # noqa: BLE001
                log.exception("send failed to %s", recipient.email)
                log_row.status = "error"
                log_row.error = str(exc)[:2000]
                errors += 1

            campaign.stats = {
                "total": len(recipients),
                "sent": sent,
                "errors": errors,
                "skipped": skipped,
            }
            await db.commit()
            await asyncio.sleep(delay)

        campaign.status = "sent" if errors == 0 or sent > 0 else "failed"
        campaign.finished_at = datetime.now(UTC)
        campaign.stats = {
            "total": len(recipients),
            "sent": sent,
            "errors": errors,
            "skipped": skipped,
        }
        await db.commit()
