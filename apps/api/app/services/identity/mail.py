"""Transactional identity email. Never logs raw tokens.

When SMTP is not configured, messages are stored in CAPTURED for tests/dev.
Production always fails closed, including when public signup is disabled.
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import HTTPException, status

from app import config as app_config

logger = logging.getLogger(__name__)

# Test/dev capture: {to, subject, kind, token?, link?} — token only when SMTP skipped
CAPTURED: list[dict[str, Any]] = []


def clear_captured() -> None:
    CAPTURED.clear()


def smtp_ready() -> bool:
    """True when mailings fallback credentials resolve (env or credentials file)."""
    try:
        from app.services.mailings.provider import load_smtp_credentials_fallback

        load_smtp_credentials_fallback()
    except Exception:
        return False
    return True


def require_smtp_for_public_identity() -> None:
    """Fail closed when signup is public in production and SMTP is unavailable."""
    settings = app_config.settings
    if not settings.auth_signup_enabled:
        return
    if not settings.is_production:
        return
    if smtp_ready():
        return
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Служебная почта не настроена. Обратитесь к администратору.",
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
    settings = app_config.settings
    entry = {
        "to": to,
        "subject": subject,
        "kind": kind,
        "link": link,
    }
    if not smtp_ready():
        if settings.is_production:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Служебная почта не настроена. Обратитесь к администратору.",
            )
        if token:
            entry["token"] = token
        CAPTURED.append(entry)
        logger.info("identity email captured (no SMTP) kind=%s to=%s", kind, to)
        return

    from app.services.mailings.provider import get_email_provider

    try:
        provider = get_email_provider()
        await provider.send(to=to, subject=subject, html=html, text=text)
    except Exception as exc:
        # Provider exceptions may contain credentials or message content.
        logger.error("identity email failed kind=%s error_type=%s", kind, type(exc).__name__)
        if not settings.is_production:
            CAPTURED.append({**entry, "failed": True})
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Не удалось отправить письмо. Попробуйте позже или обратитесь к администратору.",
        ) from exc

    if not settings.is_production:
        CAPTURED.append(entry)
    logger.info("identity email sent kind=%s to=%s", kind, to)
