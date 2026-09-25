"""Transactional identity email. Never logs raw tokens.

When SMTP is not configured, messages are stored in CAPTURED for tests/dev.
"""

from __future__ import annotations

import logging
from typing import Any

from app.config import settings

logger = logging.getLogger(__name__)

# Test/dev capture: {to, subject, kind, token?, link?} — token only when SMTP skipped
CAPTURED: list[dict[str, Any]] = []


def clear_captured() -> None:
    CAPTURED.clear()


def _smtp_ready() -> bool:
    return bool(
        (settings.mail_smtp_host or "").strip()
        and (settings.mail_smtp_user or "").strip()
        and (settings.mail_smtp_password or "").strip()
        and (settings.mail_from_email or settings.mail_smtp_user or "").strip()
    )


async def send_identity_email(
    *,
    to: str,
    subject: str,
    text: str,
    html: str,
    kind: str,
    token: str | None = None,
    link: str | None = None,
) -> None:
    entry = {
        "to": to,
        "subject": subject,
        "kind": kind,
        "link": link,
    }
    if not _smtp_ready():
        if token:
            entry["token"] = token
        CAPTURED.append(entry)
        logger.info("identity email captured (no SMTP) kind=%s to=%s", kind, to)
        return
    from app.services.mailings.provider import get_email_provider

    provider = get_email_provider()
    await provider.send(to=to, subject=subject, html=html, text=text)
    CAPTURED.append({k: v for k, v in entry.items() if k != "token"})
