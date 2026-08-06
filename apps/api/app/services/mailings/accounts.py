"""Org-scoped mail account (SMTP/IMAP) stored in OrgSetting."""

from __future__ import annotations

import asyncio
import imaplib
import smtplib
import ssl
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.crypto import decrypt_secret, encrypt_secret
from app.models import OrgSetting

SETTING_KEY = "mailings.mail_account"

PRESETS: dict[str, dict[str, Any]] = {
    "mailru": {
        "label": "Mail.ru / VK Mail",
        "smtp_host": "smtp.mail.ru",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "imap_host": "imap.mail.ru",
        "imap_port": 993,
        "imap_security": "ssl",
    },
    "yandex": {
        "label": "Яндекс Почта",
        "smtp_host": "smtp.yandex.ru",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "imap_host": "imap.yandex.ru",
        "imap_port": 993,
        "imap_security": "ssl",
    },
    "gmail": {
        "label": "Gmail",
        "smtp_host": "smtp.gmail.com",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "imap_host": "imap.gmail.com",
        "imap_port": 993,
        "imap_security": "ssl",
    },
    "custom": {
        "label": "Свои серверы",
        "smtp_host": "",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "imap_host": "",
        "imap_port": 993,
        "imap_security": "ssl",
    },
}


def _empty_account() -> dict[str, Any]:
    return {
        "enabled": False,
        "preset": "mailru",
        "from_name": "WorldCashBox",
        "from_email": "",
        "smtp_host": "smtp.mail.ru",
        "smtp_port": 465,
        "smtp_security": "ssl",
        "smtp_user": "",
        "smtp_password_enc": "",
        "imap_enabled": True,
        "imap_host": "imap.mail.ru",
        "imap_port": 993,
        "imap_security": "ssl",
        "imap_user": "",
        "imap_password_enc": "",
        "updated_at": None,
    }


async def get_row(db: AsyncSession, org_id: str) -> OrgSetting | None:
    return (
        await db.execute(select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == SETTING_KEY))
    ).scalar_one_or_none()


async def get_raw_account(db: AsyncSession, org_id: str) -> dict[str, Any]:
    row = await get_row(db, org_id)
    base = _empty_account()
    if not row or not isinstance(row.value, dict):
        return base
    merged = {**base, **row.value}
    merged["smtp_port"] = int(merged.get("smtp_port") or 465)
    merged["imap_port"] = int(merged.get("imap_port") or 993)
    return merged


def account_to_public(raw: dict[str, Any]) -> dict[str, Any]:
    """Safe for API — no secrets."""
    has_smtp_pw = bool(str(raw.get("smtp_password_enc") or "").strip())
    has_imap_pw = bool(str(raw.get("imap_password_enc") or "").strip())
    return {
        "enabled": bool(raw.get("enabled")),
        "preset": str(raw.get("preset") or "custom"),
        "from_name": str(raw.get("from_name") or ""),
        "from_email": str(raw.get("from_email") or ""),
        "smtp_host": str(raw.get("smtp_host") or ""),
        "smtp_port": int(raw.get("smtp_port") or 465),
        "smtp_security": str(raw.get("smtp_security") or "ssl"),
        "smtp_user": str(raw.get("smtp_user") or ""),
        "smtp_password_set": has_smtp_pw,
        "imap_enabled": bool(raw.get("imap_enabled", True)),
        "imap_host": str(raw.get("imap_host") or ""),
        "imap_port": int(raw.get("imap_port") or 993),
        "imap_security": str(raw.get("imap_security") or "ssl"),
        "imap_user": str(raw.get("imap_user") or ""),
        "imap_password_set": has_imap_pw,
        "updated_at": raw.get("updated_at"),
        "presets": {k: {"label": v["label"]} for k, v in PRESETS.items()},
    }


def account_to_smtp_creds(raw: dict[str, Any]) -> dict[str, str | int] | None:
    if not raw.get("enabled"):
        return None
    password_enc = str(raw.get("smtp_password_enc") or "").strip()
    if not password_enc:
        return None
    user = str(raw.get("smtp_user") or raw.get("from_email") or "").strip()
    host = str(raw.get("smtp_host") or "").strip()
    if not user or not host:
        return None
    return {
        "host": host,
        "port": int(raw.get("smtp_port") or 465),
        "security": str(raw.get("smtp_security") or "ssl"),
        "user": user,
        "password": decrypt_secret(password_enc),
        "from_email": str(raw.get("from_email") or user).strip(),
        "from_name": str(raw.get("from_name") or "WorldCashBox").strip(),
    }


async def put_account(
    db: AsyncSession,
    payload: dict[str, Any],
    *,
    org_id: str,
    actor_id: str | None = None,
) -> dict[str, Any]:
    current = await get_raw_account(db, org_id)
    preset = str(payload.get("preset") or current.get("preset") or "custom").strip()
    if preset in PRESETS and preset != "custom":
        defaults = PRESETS[preset]
    else:
        defaults = {}

    next_row = {**current}
    for key in (
        "from_name",
        "from_email",
        "smtp_host",
        "smtp_security",
        "smtp_user",
        "imap_host",
        "imap_security",
        "imap_user",
    ):
        if key in payload and payload[key] is not None:
            next_row[key] = str(payload[key]).strip()

    if "smtp_port" in payload and payload["smtp_port"] is not None:
        next_row["smtp_port"] = int(payload["smtp_port"])
    if "imap_port" in payload and payload["imap_port"] is not None:
        next_row["imap_port"] = int(payload["imap_port"])
    if "imap_enabled" in payload and payload["imap_enabled"] is not None:
        next_row["imap_enabled"] = bool(payload["imap_enabled"])
    if "enabled" in payload and payload["enabled"] is not None:
        next_row["enabled"] = bool(payload["enabled"])

    next_row["preset"] = preset
    if defaults:
        next_row["smtp_host"] = next_row.get("smtp_host") or defaults.get("smtp_host") or ""
        next_row["smtp_port"] = int(next_row.get("smtp_port") or defaults.get("smtp_port") or 465)
        next_row["smtp_security"] = next_row.get("smtp_security") or defaults.get("smtp_security") or "ssl"
        next_row["imap_host"] = next_row.get("imap_host") or defaults.get("imap_host") or ""
        next_row["imap_port"] = int(next_row.get("imap_port") or defaults.get("imap_port") or 993)
        next_row["imap_security"] = next_row.get("imap_security") or defaults.get("imap_security") or "ssl"

    smtp_password = payload.get("smtp_password")
    if isinstance(smtp_password, str) and smtp_password.strip():
        next_row["smtp_password_enc"] = encrypt_secret(smtp_password.strip())

    imap_password = payload.get("imap_password")
    if isinstance(imap_password, str) and imap_password.strip():
        next_row["imap_password_enc"] = encrypt_secret(imap_password.strip())

    # If enabling, require password somehow
    if next_row.get("enabled") and not str(next_row.get("smtp_password_enc") or "").strip():
        raise ValueError("Укажите пароль SMTP (или пароль приложения)")

    if not next_row.get("smtp_user"):
        next_row["smtp_user"] = next_row.get("from_email") or ""
    if not next_row.get("imap_user"):
        next_row["imap_user"] = next_row.get("smtp_user") or next_row.get("from_email") or ""

    next_row["updated_at"] = datetime.now(UTC).isoformat()
    next_row["enabled"] = True  # saving from UI means activate

    row = await get_row(db, org_id)
    if not row:
        row = OrgSetting(id=str(uuid4()), org_id=org_id, key=SETTING_KEY, value=next_row)
        db.add(row)
    else:
        row.value = next_row
    row.updated_by = actor_id
    row.updated_at = datetime.now(UTC)
    await db.flush()
    return account_to_public(next_row)


async def clear_account(db: AsyncSession, *, org_id: str, actor_id: str | None = None) -> None:
    row = await get_row(db, org_id)
    if not row:
        return
    empty = _empty_account()
    empty["updated_at"] = datetime.now(UTC).isoformat()
    row.value = empty
    row.updated_by = actor_id
    row.updated_at = datetime.now(UTC)
    await db.flush()


def test_smtp_connection(creds: dict[str, str | int]) -> None:
    host = str(creds["host"])
    port = int(creds["port"])
    user = str(creds["user"])
    password = str(creds["password"])
    security = str(creds.get("security") or "ssl").lower()
    context = ssl.create_default_context()
    if security == "starttls" or port == 587:
        with smtplib.SMTP(host, port, timeout=30) as smtp:
            smtp.ehlo()
            smtp.starttls(context=context)
            smtp.ehlo()
            smtp.login(user, password)
    elif security == "none":
        with smtplib.SMTP(host, port, timeout=30) as smtp:
            smtp.login(user, password)
    else:
        with smtplib.SMTP_SSL(host, port, context=context, timeout=30) as smtp:
            smtp.login(user, password)


def test_imap_connection(
    *,
    host: str,
    port: int,
    user: str,
    password: str,
    security: str = "ssl",
) -> None:
    security = (security or "ssl").lower()
    if security == "starttls" or port == 143:
        client = imaplib.IMAP4(host, port, timeout=30)
        client.starttls(ssl.create_default_context())
    else:
        client = imaplib.IMAP4_SSL(host, port, timeout=30)
    try:
        typ, _ = client.login(user, password)
        if typ != "OK":
            raise RuntimeError("IMAP login failed")
        client.select("INBOX", readonly=True)
    finally:
        try:
            client.logout()
        except Exception:
            pass


async def test_account_payload(payload: dict[str, Any], current: dict[str, Any]) -> dict[str, Any]:
    """Build temporary creds from form + existing secrets and test SMTP/IMAP."""
    merged = {**current}
    for key in (
        "from_name",
        "from_email",
        "smtp_host",
        "smtp_security",
        "smtp_user",
        "imap_host",
        "imap_security",
        "imap_user",
    ):
        if key in payload and payload[key] is not None:
            merged[key] = str(payload[key]).strip()
    if payload.get("smtp_port") is not None:
        merged["smtp_port"] = int(payload["smtp_port"])
    if payload.get("imap_port") is not None:
        merged["imap_port"] = int(payload["imap_port"])
    if "imap_enabled" in payload and payload["imap_enabled"] is not None:
        merged["imap_enabled"] = bool(payload["imap_enabled"])

    smtp_password = payload.get("smtp_password")
    if isinstance(smtp_password, str) and smtp_password.strip():
        password = smtp_password.strip()
    elif merged.get("smtp_password_enc"):
        password = decrypt_secret(str(merged["smtp_password_enc"]))
    else:
        raise ValueError("Укажите пароль SMTP для проверки")

    user = str(merged.get("smtp_user") or merged.get("from_email") or "").strip()
    host = str(merged.get("smtp_host") or "").strip()
    if not user or not host:
        raise ValueError("Укажите SMTP-сервер и логин")

    smtp_creds = {
        "host": host,
        "port": int(merged.get("smtp_port") or 465),
        "security": str(merged.get("smtp_security") or "ssl"),
        "user": user,
        "password": password,
    }
    await asyncio.to_thread(test_smtp_connection, smtp_creds)
    result: dict[str, Any] = {"smtp_ok": True, "imap_ok": None, "imap_skipped": False}

    if merged.get("imap_enabled", True) and str(merged.get("imap_host") or "").strip():
        imap_password = payload.get("imap_password")
        if isinstance(imap_password, str) and imap_password.strip():
            ipass = imap_password.strip()
        elif merged.get("imap_password_enc"):
            ipass = decrypt_secret(str(merged["imap_password_enc"]))
        else:
            ipass = password
        iuser = str(merged.get("imap_user") or user).strip()
        await asyncio.to_thread(
            test_imap_connection,
            host=str(merged["imap_host"]).strip(),
            port=int(merged.get("imap_port") or 993),
            user=iuser,
            password=ipass,
            security=str(merged.get("imap_security") or "ssl"),
        )
        result["imap_ok"] = True
    else:
        result["imap_skipped"] = True
    return result
