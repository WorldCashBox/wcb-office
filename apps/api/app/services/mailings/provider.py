"""Email provider abstraction — SMTP now, Unisender later."""

from __future__ import annotations

import asyncio
import json
import smtplib
import ssl
from email.message import EmailMessage
from pathlib import Path
from typing import Protocol

from app.config import ROOT_DIR, settings


class EmailProvider(Protocol):
    async def send(
        self,
        *,
        to: str,
        subject: str,
        html: str,
        text: str,
        reply_to: str | None = None,
    ) -> None: ...


def _first_existing(*candidates: Path) -> Path | None:
    for path in candidates:
        if path and path.is_file():
            return path
    return None


def load_smtp_credentials() -> dict[str, str | int]:
    """Resolve SMTP settings from env overrides or Mail.ru credentials file."""
    user = (settings.mail_smtp_user or "").strip()
    password = (settings.mail_smtp_password or "").strip()
    host = (settings.mail_smtp_host or "").strip()
    port = int(settings.mail_smtp_port or 465)
    from_email = (settings.mail_from_email or "").strip()
    from_name = (settings.mail_from_name or "WorldCashBox").strip()

    if user and password:
        return {
            "host": host or "smtp.mail.ru",
            "port": port,
            "user": user,
            "password": password,
            "from_email": from_email or user,
            "from_name": from_name,
        }

    raw_env = (settings.mailru_credentials_path or "").strip()
    path = _first_existing(
        Path(raw_env) if raw_env else Path(),
        ROOT_DIR / "secrets" / "mailru" / "credentials.local.json",
        Path.home() / ".secrets" / "mailru" / "credentials.local.json",
    )
    if not path:
        raise RuntimeError(
            "SMTP not configured: set MAIL_SMTP_USER/MAIL_SMTP_PASSWORD "
            "or place secrets/mailru/credentials.local.json"
        )

    data = json.loads(path.read_text(encoding="utf-8"))
    profiles = data.get("profiles") or {}
    profile_name = (settings.mailru_profile or data.get("default_profile") or "personal").strip()
    profile = profiles.get(profile_name) or {}
    email = str(profile.get("email") or "").strip()
    app_password = str(profile.get("app_password") or "").strip()
    if not email or not app_password:
        raise RuntimeError(f"Mail.ru profile «{profile_name}» missing email/app_password in {path}")

    return {
        "host": str(profile.get("smtp_host") or host or "smtp.mail.ru"),
        "port": int(profile.get("smtp_port") or port or 465),
        "user": email,
        "password": app_password,
        "from_email": from_email or email,
        "from_name": from_name,
    }


class SmtpProvider:
    def __init__(self, creds: dict[str, str | int] | None = None) -> None:
        self.creds = creds or load_smtp_credentials()

    async def send(
        self,
        *,
        to: str,
        subject: str,
        html: str,
        text: str,
        reply_to: str | None = None,
    ) -> None:
        await asyncio.to_thread(self._send_sync, to, subject, html, text, reply_to)

    def _send_sync(
        self,
        to: str,
        subject: str,
        html: str,
        text: str,
        reply_to: str | None,
    ) -> None:
        msg = EmailMessage()
        from_email = str(self.creds["from_email"])
        from_name = str(self.creds["from_name"])
        msg["From"] = f"{from_name} <{from_email}>" if from_name else from_email
        msg["To"] = to
        msg["Subject"] = subject
        if reply_to:
            msg["Reply-To"] = reply_to
        body_text = text or " "
        msg.set_content(body_text)
        if html:
            msg.add_alternative(html, subtype="html")

        host = str(self.creds["host"])
        port = int(self.creds["port"])
        user = str(self.creds["user"])
        password = str(self.creds["password"])
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(host, port, context=context, timeout=60) as smtp:
            smtp.login(user, password)
            smtp.send_message(msg)


class UnisenderProvider:
    """Stub for wave 2 — not wired in v1."""

    async def send(
        self,
        *,
        to: str,
        subject: str,
        html: str,
        text: str,
        reply_to: str | None = None,
    ) -> None:
        raise RuntimeError("Unisender provider is not configured yet (MAIL_PROVIDER=smtp)")


def get_email_provider() -> EmailProvider:
    provider = (settings.mail_provider or "smtp").strip().lower()
    if provider == "unisender":
        return UnisenderProvider()
    if provider != "smtp":
        raise RuntimeError(f"Unknown MAIL_PROVIDER={provider!r}")
    return SmtpProvider()


def sender_status() -> dict[str, object]:
    """Public-safe status of outbound mail (no secrets)."""
    provider = (settings.mail_provider or "smtp").strip().lower()
    try:
        creds = load_smtp_credentials()
        return {
            "configured": True,
            "provider": provider,
            "from_email": str(creds.get("from_email") or ""),
            "from_name": str(creds.get("from_name") or ""),
            "host": str(creds.get("host") or ""),
            "hint": "",
            "howto": _sender_howto(ok=True),
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "configured": False,
            "provider": provider,
            "from_email": "",
            "from_name": (settings.mail_from_name or "WorldCashBox").strip(),
            "host": "",
            "hint": str(exc)[:300],
            "howto": _sender_howto(ok=False),
        }


def _sender_howto(*, ok: bool) -> list[str]:
    if ok:
        return [
            "Письма уходят от имени адреса выше.",
            "Тестовое письмо сначала приходит вам — проверьте Входящие и Спам.",
            "Для корпоративного @worldcashbox.ru нужен тариф почты с SMTP или Unisender.",
        ]
    return [
        "Нужна почта для отправки: пароль приложения Mail.ru или SMTP в настройках сервера.",
        "Файл на сервере: secrets/mailru/credentials.local.json (профиль personal).",
        "Либо переменные MAIL_SMTP_USER / MAIL_SMTP_PASSWORD / MAIL_FROM_EMAIL в .env Office.",
        "В личном Mail.ru: Настройки → Безопасность → Пароли для внешних приложений.",
    ]
