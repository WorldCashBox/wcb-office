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
from app.services.mailings.accounts import account_to_smtp_creds, get_raw_account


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


def load_smtp_credentials_fallback() -> dict[str, str | int]:
    """Env or Mail.ru credentials file (no DB)."""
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
            "security": "ssl" if port == 465 else ("starttls" if port == 587 else "ssl"),
            "user": user,
            "password": password,
            "from_email": from_email or user,
            "from_name": from_name,
            "source": "env",
        }

    raw_env = (settings.mailru_credentials_path or "").strip()
    path = _first_existing(
        Path(raw_env) if raw_env else Path(),
        ROOT_DIR / "secrets" / "mailru" / "credentials.local.json",
        Path.home() / ".secrets" / "mailru" / "credentials.local.json",
    )
    if not path:
        raise RuntimeError(
            "SMTP не настроен: привяжите почту в Office или задайте "
            "MAIL_SMTP_* / secrets/mailru/credentials.local.json"
        )

    data = json.loads(path.read_text(encoding="utf-8"))
    profiles = data.get("profiles") or {}
    profile_name = (settings.mailru_profile or data.get("default_profile") or "personal").strip()
    profile = profiles.get(profile_name) or {}
    email = str(profile.get("email") or "").strip()
    app_password = str(profile.get("app_password") or "").strip()
    if not email or not app_password:
        raise RuntimeError(f"Mail.ru профиль «{profile_name}» без email/пароля в {path}")

    return {
        "host": str(profile.get("smtp_host") or host or "smtp.mail.ru"),
        "port": int(profile.get("smtp_port") or port or 465),
        "security": "ssl",
        "user": email,
        "password": app_password,
        "from_email": from_email or email,
        "from_name": from_name,
        "source": "file",
    }


def load_smtp_credentials(org_account: dict | None = None) -> dict[str, str | int]:
    """Prefer org UI account, then env/file."""
    if org_account:
        creds = account_to_smtp_creds(org_account)
        if creds:
            creds = {**creds, "source": "office"}
            return creds
    return load_smtp_credentials_fallback()


async def resolve_smtp_credentials(db, org_id: str) -> dict[str, str | int]:
    raw = await get_raw_account(db, org_id)
    return load_smtp_credentials(raw)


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
        security = str(self.creds.get("security") or "ssl").lower()
        context = ssl.create_default_context()
        if security == "starttls" or port == 587:
            with smtplib.SMTP(host, port, timeout=60) as smtp:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
                smtp.login(user, password)
                smtp.send_message(msg)
        elif security == "none":
            with smtplib.SMTP(host, port, timeout=60) as smtp:
                smtp.login(user, password)
                smtp.send_message(msg)
        else:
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


def get_email_provider(creds: dict[str, str | int] | None = None) -> EmailProvider:
    provider = (settings.mail_provider or "smtp").strip().lower()
    if provider == "unisender":
        return UnisenderProvider()
    if provider != "smtp":
        raise RuntimeError(f"Unknown MAIL_PROVIDER={provider!r}")
    return SmtpProvider(creds)


async def sender_status(db=None, org_id: str = "wcb") -> dict[str, object]:
    """Public-safe status of outbound mail (no secrets)."""
    provider = (settings.mail_provider or "smtp").strip().lower()
    org_account = None
    if db is not None:
        org_account = await get_raw_account(db, org_id)
    try:
        creds = load_smtp_credentials(org_account)
        source = str(creds.get("source") or "")
        source_label = {
            "office": "привязана в Office",
            "env": "из настроек сервера",
            "file": "из файла на сервере",
        }.get(source, source)
        return {
            "configured": True,
            "provider": provider,
            "from_email": str(creds.get("from_email") or ""),
            "from_name": str(creds.get("from_name") or ""),
            "host": str(creds.get("host") or ""),
            "source": source,
            "source_label": source_label,
            "hint": "",
            "howto": _sender_howto(ok=True),
            "editable": True,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "configured": False,
            "provider": provider,
            "from_email": "",
            "from_name": (settings.mail_from_name or "WorldCashBox").strip(),
            "host": "",
            "source": "",
            "source_label": "",
            "hint": str(exc)[:300],
            "howto": _sender_howto(ok=False),
            "editable": True,
        }


def _sender_howto(*, ok: bool) -> list[str]:
    if ok:
        return [
            "Письма уходят от имени адреса выше.",
            "Можно сменить почту кнопкой «Привязать почту».",
            "Тестовое письмо сначала приходит вам — проверьте Входящие и Спам.",
        ]
    return [
        "Нажмите «Привязать почту» и введите SMTP (и при желании IMAP).",
        "Для Mail.ru / Яндекса обычно нужен пароль приложения, не основной пароль.",
        "Корпоративная @worldcashbox.ru на VK WorkSpace может требовать тариф с внешними клиентами.",
    ]
