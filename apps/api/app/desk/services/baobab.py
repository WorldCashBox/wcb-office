"""Клиент Baobab: каналы Telegram, MAX и WhatsApp."""

from __future__ import annotations

import ipaddress
from typing import Any
from urllib.parse import urljoin, urlparse, urlunparse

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


def _normalize(url: str) -> str:
    parsed = urlparse(url)
    path = "/" + "/".join(part for part in parsed.path.split("/") if part)
    return urlunparse(parsed._replace(path=path or "/"))


def _sniff(body: bytes, ctype: str) -> str:
    if body.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if body.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if body.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if body.startswith(b"RIFF") and body[8:12] == b"WEBP":
        return "image/webp"
    if body.startswith(b"OggS"):
        return "audio/ogg"
    if body.startswith(b"ID3") or body[:2] == b"\xff\xfb":
        return "audio/mpeg"
    if body.startswith(b"%PDF"):
        return "application/pdf"
    if ctype.startswith(("image/", "audio/", "video/")) or ctype == "application/pdf":
        return ctype
    return ""


def _json_link(data: Any, depth: int = 0) -> str:
    if depth > 3 or not isinstance(data, dict):
        return ""
    for key in ("url", "downloadUrl", "download_url", "href", "fileUrl", "contentUrl", "src"):
        value = data.get(key)
        if isinstance(value, str) and (value.startswith("https://") or value.startswith("/")):
            return value.strip()
    for value in data.values():
        if isinstance(value, dict):
            found = _json_link(value, depth + 1)
            if found:
                return found
    return ""


def _seed_urls(start: str, base_url: str) -> list[str]:
    first = _normalize(start)
    seeds = [first]
    parsed = urlparse(first)
    parts = [part for part in parsed.path.split("/") if part]
    if "attachments" in parts:
        att = parts[parts.index("attachments") + 1] if parts.index("attachments") + 1 < len(parts) else ""
        if att:
            root = base_url.rstrip("/")
            seeds.extend(
                [
                    f"{root}/attachments/{att}",
                    f"{root}/attachments/{att}/content",
                    f"{root}/attachments/{att}/download",
                    f"{root}/attachments/{att}/file",
                    f"{root}/files/{att}",
                    f"{root}/media/{att}",
                ]
            )
    for suffix in ("/content", "/file", "/download", "/raw", "/data"):
        if not first.rstrip("/").endswith(suffix):
            seeds.append(first.rstrip("/") + suffix)
    out: list[str] = []
    seen: set[str] = set()
    for item in seeds:
        item = _normalize(item)
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


async def fetch_media(start: str, key: str, base_url: str) -> tuple[bytes, str]:
    """Скачать вложение. Ключ уходит только на Baobab, редирект на хранилище — без ключа."""
    baobab_host = urlparse(base_url).hostname or "baobab.worldcashbox.ru"
    first = _normalize(start)
    queue = _seed_urls(start, base_url)
    seen: set[str] = set()
    accepts = ("*/*", "application/octet-stream", "image/*,audio/*,application/octet-stream", "application/json")
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        hops = 0
        while queue and hops < 12:
            current = queue.pop(0)
            if current.startswith("/"):
                current = urljoin(base_url if base_url.endswith("/") else base_url + "/", current.lstrip("/"))
            current = _normalize(current)
            if current in seen:
                continue
            seen.add(current)
            hops += 1
            parsed = urlparse(current)
            if parsed.scheme != "https" or not _public_host(parsed.hostname):
                continue
            if hops == 1 and not _same_service(parsed.hostname, baobab_host):
                raise BaobabError(404, "media")
            for accept in accepts:
                headers = {"Accept": accept}
                if _same_service(parsed.hostname, baobab_host):
                    headers["Authorization"] = f"Bearer {key}"
                    headers["X-Api-Key"] = key
                resp = await client.get(current, headers=headers)
                if resp.status_code in {301, 302, 303, 307, 308}:
                    loc = resp.headers.get("location") or ""
                    if loc:
                        queue.insert(0, urljoin(current, loc))
                    break
                if resp.status_code >= 400 or len(resp.content) > 20_000_000:
                    continue
                ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
                sniffed = _sniff(resp.content, ctype)
                if sniffed and "json" not in ctype and resp.content[:1] not in {b"{", b"["}:
                    return resp.content, sniffed
                if "json" in ctype or resp.content[:1] in {b"{", b"["}:
                    try:
                        data = resp.json()
                    except ValueError:
                        data = None
                    link = _json_link(data)
                    if link:
                        queue.insert(0, urljoin(current, link))
                        break
                    if isinstance(data, dict):
                        for nested in data.get("attachments") or []:
                            if isinstance(nested, dict):
                                link = _json_link(nested)
                                if link:
                                    queue.insert(0, urljoin(current, link))
                                    break
                elif len(resp.content) > 64:
                    return resp.content, ctype or "application/octet-stream"
    raise BaobabError(404, "media")


def phone_key(raw: str) -> str:
    """Номер в виде 7XXXXXXXXXX. Пустая строка, если цифр меньше десяти."""
    digits = "".join(ch for ch in str(raw or "") if ch.isdigit())
    if len(digits) == 11 and digits.startswith("8"):
        digits = "7" + digits[1:]
    elif len(digits) == 10:
        digits = "7" + digits
    if len(digits) < 11:
        return ""
    return digits


def _chat_blob(chat: dict[str, Any]) -> str:
    parts: list[str] = []
    for key in ("title", "phone", "peer", "contactPhone", "username", "name", "externalId"):
        value = chat.get(key)
        if isinstance(value, str):
            parts.append(value)
        elif isinstance(value, dict):
            parts.append(str(value.get("phone") or value.get("title") or ""))
    return " ".join(parts)


def pick_chat(chats: list[dict[str, Any]], *, phone: str, transport: str) -> str:
    """Уже открытый диалог Baobab с этим номером и транспортом."""
    needle = phone_key(phone)
    if len(needle) < 11:
        return ""
    tail = needle[-10:]
    found = ""
    for chat in chats:
        if not isinstance(chat, dict) or chat.get("kind") not in (None, "dialog"):
            continue
        if transport and str(chat.get("transport") or "") != transport:
            continue
        blob = "".join(ch for ch in _chat_blob(chat) if ch.isdigit())
        if tail and tail in blob:
            found = str(chat.get("id") or "")
    return found


def chat_id_from(data: Any) -> str:
    if not isinstance(data, dict):
        return ""
    for key in ("id", "chatId", "chat_id"):
        value = data.get(key)
        if value:
            return str(value)
    chat = data.get("chat")
    if isinstance(chat, dict) and chat.get("id"):
        return str(chat["id"])
    return ""


async def open_dialog(
    url: str,
    key: str,
    *,
    transport: str,
    phone: str,
    title: str,
) -> str:
    """Найти диалог Baobab по телефону или открыть новый, не дожидаясь сообщения клиента."""
    number = phone_key(phone)
    if not number:
        raise BaobabError(400, "В сделке нет телефона — написать клиенту некуда")
    channels = await list_channels(url, key)
    channel_id = ""
    for item in channels:
        if str(item.get("transport") or "") != transport:
            continue
        channel_id = str(item.get("id") or "")
        if item.get("status") == "connected":
            break
    if not channel_id:
        raise BaobabError(404, "Этот мессенджер не подключён")
    chats = await list_chats(url, key)
    existing = pick_chat(chats, phone=number, transport=transport)
    if existing:
        return existing
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            f"{url}/chats",
            headers={**_headers(key), "Content-Type": "application/json"},
            json={
                "channelId": channel_id,
                "transport": transport,
                "phone": number,
                "title": (title or number)[:120],
            },
        )
    if resp.status_code >= 400:
        raise BaobabError(resp.status_code, "Не удалось открыть диалог в мессенджере")
    try:
        payload = resp.json()
    except ValueError:
        payload = None
    chat_id = chat_id_from(payload)
    if not chat_id:
        raise BaobabError(502, "Мессенджер не вернул диалог")
    return chat_id


async def send_message(url: str, key: str, chat_id: str, text: str) -> None:
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            f"{url}/chats/{chat_id}/messages",
            headers={**_headers(key), "Content-Type": "application/json"},
            json={"text": text},
        )
    if resp.status_code >= 400:
        raise BaobabError(resp.status_code, resp.text[:180])
