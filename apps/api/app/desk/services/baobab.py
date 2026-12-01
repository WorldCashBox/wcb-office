"""Клиент Baobab: каналы Telegram, MAX и WhatsApp."""

from __future__ import annotations

import ipaddress
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

from app.desk.config import get_settings
from app.desk.models import Organization


class BaobabError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        self.status = status
        self.detail = detail
        super().__init__(detail)


def credentials(org: Organization | None) -> tuple[str, str]:
    cfg = get_settings()
    url = (cfg.baobab_api_url or "").strip()
    key = (cfg.baobab_api_key or "").strip()
    stored: dict[str, Any] = {}
    if org and isinstance(org.settings, dict):
        raw = org.settings.get("baobab")
        if isinstance(raw, dict):
            stored = raw
    if not url:
        url = str(stored.get("url") or "").strip()
    if not key:
        key = str(stored.get("api_key") or "").strip()
    if not url:
        url = "https://baobab.worldcashbox.ru/v1"
    return url.rstrip("/"), key


def _headers(key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {key}",
        "X-Api-Key": key,
        "Accept": "application/json",
    }


async def _get(url: str, key: str, path: str) -> Any:
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(f"{url}{path}", headers=_headers(key))
    if resp.status_code >= 400:
        raise BaobabError(resp.status_code, resp.text[:180])
    return resp.json()


async def list_channels(url: str, key: str) -> list[dict[str, Any]]:
    data = await _get(url, key, "/channels")
    rows = data.get("channels") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


async def list_chats(url: str, key: str) -> list[dict[str, Any]]:
    data = await _get(url, key, "/chats")
    rows = data.get("chats") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


async def list_messages(url: str, key: str, chat_id: str) -> list[dict[str, Any]]:
    data = await _get(url, key, f"/chats/{chat_id}/messages")
    rows = data.get("messages") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


def _public_host(hostname: str | None) -> bool:
    if not hostname:
        return False
    host = hostname.lower().rstrip(".")
    if host in {"localhost", "metadata.google.internal"} or host.endswith(".local") or host.endswith(".internal"):
        return False
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return True
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _same_service(hostname: str | None, baobab_host: str) -> bool:
    if not hostname:
        return False
    host = hostname.lower()
    return host == baobab_host or host == "baobab.worldcashbox.ru" or host.endswith(".worldcashbox.ru")


async def fetch_media(start: str, key: str, base_url: str) -> tuple[bytes, str]:
    """Скачать вложение. Ключ уходит только на Baobab, редирект на хранилище — без ключа."""
    baobab_host = urlparse(base_url).hostname or "baobab.worldcashbox.ru"
    current = start
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        for hop in range(4):
            parsed = urlparse(current)
            if parsed.scheme != "https" or not _public_host(parsed.hostname):
                raise BaobabError(404, "media")
            if hop == 0 and not _same_service(parsed.hostname, baobab_host):
                raise BaobabError(404, "media")
            headers = {"Accept": "*/*"}
            if _same_service(parsed.hostname, baobab_host):
                headers["Authorization"] = f"Bearer {key}"
                headers["X-Api-Key"] = key
            resp = await client.get(current, headers=headers)
            if resp.status_code in {301, 302, 303, 307, 308}:
                loc = resp.headers.get("location") or ""
                if not loc:
                    raise BaobabError(404, "media")
                current = urljoin(current, loc)
                continue
            if resp.status_code >= 400 or len(resp.content) > 20_000_000:
                raise BaobabError(resp.status_code or 404, "media")
            ctype = (resp.headers.get("content-type") or "application/octet-stream").split(";")[0].strip().lower()
            if ctype in {"application/json", "text/json"} and hop < 3:
                nested = ""
                try:
                    data = resp.json()
                except ValueError:
                    data = None
                if isinstance(data, dict):
                    nested = str(data.get("url") or data.get("downloadUrl") or data.get("href") or "").strip()
                if nested:
                    current = urljoin(current, nested)
                    continue
                raise BaobabError(404, "media")
            return resp.content, ctype or "application/octet-stream"
    raise BaobabError(404, "media")


async def send_message(url: str, key: str, chat_id: str, text: str) -> None:
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            f"{url}/chats/{chat_id}/messages",
            headers={**_headers(key), "Content-Type": "application/json"},
            json={"text": text},
        )
    if resp.status_code >= 400:
        raise BaobabError(resp.status_code, resp.text[:180])
