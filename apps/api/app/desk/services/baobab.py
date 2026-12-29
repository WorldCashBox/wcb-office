"""Клиент Baobab: каналы Telegram, MAX и WhatsApp."""

from __future__ import annotations

import ipaddress
import json
import re
from typing import Any
from urllib.parse import quote, urljoin, urlparse, urlunparse

import httpx

from app.desk.config import get_settings
from app.desk.models import Organization


class BaobabError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        self.status = status
        self.detail = detail
        super().__init__(detail)


def outbound_author(item: dict[str, Any] | None) -> str:
    """Имя сотрудника в исходящем сообщении Баобаба. Пусто, если его нет."""
    if not isinstance(item, dict):
        return ""
    for key in ("authorName", "senderName", "operatorName", "fromName", "userName"):
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()[:80]
    for key in ("author", "sender", "operator", "user", "from"):
        value = item.get(key)
        if isinstance(value, str):
            text = value.strip()
            if text and text.casefold() not in {"out", "in", "manager", "operator", "client", "user"}:
                return text[:80]
        if isinstance(value, dict):
            for name_key in ("name", "fullName", "full_name", "displayName", "display_name"):
                name = value.get(name_key)
                if isinstance(name, str) and name.strip():
                    return name.strip()[:80]
    return ""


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


_MAX_SYNC_BYTES = 8 * 1024 * 1024


async def _get(url: str, key: str, path: str, client: httpx.AsyncClient | None = None) -> Any:
    if client is None:
        # Keep the existing behavior for interactive queries and outbound relay.
        async with httpx.AsyncClient(timeout=30.0) as owned:
            resp = await owned.get(f"{url}{path}", headers=_headers(key))
        if resp.status_code >= 400:
            raise BaobabError(resp.status_code, resp.text[:180])
        return resp.json()
    headers = {**_headers(key), "Accept-Encoding": "identity"}
    async with client.stream("GET", f"{url}{path}", headers=headers) as resp:
        if resp.status_code >= 400:
            raise BaobabError(resp.status_code, "Baobab GET failed")
        body = bytearray()
        async for part in resp.aiter_bytes(chunk_size=65536):
            if len(body) + len(part) > _MAX_SYNC_BYTES:
                raise BaobabError(502, "Baobab JSON response too large")
            body.extend(part)
        try:
            return json.loads(body)
        except ValueError as exc:
            raise BaobabError(502, "Invalid Baobab response") from exc


async def list_channels(url: str, key: str, *, client: httpx.AsyncClient | None = None) -> list[dict[str, Any]]:
    data = await _get(url, key, "/channels", client)
    rows = data.get("channels") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


async def list_chats(url: str, key: str, query: str = "", *, client: httpx.AsyncClient | None = None) -> list[dict[str, Any]]:
    path = "/chats"
    if query:
        path += "?query=" + quote(query)
    data = await _get(url, key, path, client)
    rows = data.get("chats") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


async def list_messages(url: str, key: str, chat_id: str, *, client: httpx.AsyncClient | None = None) -> list[dict[str, Any]]:
    data = await _get(url, key, f"/chats/{chat_id}/messages", client)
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


def _fold_name(value: str) -> str:
    cleaned = "".join(ch.lower() if ch.isalnum() or ch.isspace() else " " for ch in str(value or ""))
    return " ".join(cleaned.split())


def _same_channel(chat: dict[str, Any], transport: str, channel_id: str) -> bool:
    """Чат того же мессенджера. У MAX transport иногда пустой — тогда сверяем канал."""
    chat_transport = str(chat.get("transport") or "")
    if chat_transport:
        return not transport or chat_transport == transport
    if channel_id:
        return str(chat.get("channelId") or chat.get("channel_id") or "") == channel_id
    return not transport


def pick_chat(
    chats: list[dict[str, Any]],
    *,
    phone: str,
    transport: str,
    title: str = "",
    company: str = "",
    channel_id: str = "",
) -> str:
    """Уже открытый диалог: по номеру, а если номера в чате нет — по точному имени."""
    needle = phone_key(phone)
    tail = needle[-10:] if len(needle) >= 11 else ""
    wanted = [name for name in (_fold_name(title), _fold_name(company)) if len(name) >= 5]
    phone_hit = ""
    name_hits: list[str] = []
    for chat in chats:
        if not isinstance(chat, dict) or chat.get("kind") not in (None, "dialog"):
            continue
        if not _same_channel(chat, transport, channel_id):
            continue
        chat_id = str(chat.get("id") or "")
        if not chat_id:
            continue
        blob = "".join(ch for ch in _chat_blob(chat) if ch.isdigit())
        if tail and tail in blob:
            phone_hit = chat_id
        label = _fold_name(str(chat.get("title") or chat.get("name") or ""))
        if label and label in wanted:
            name_hits.append(chat_id)
    if phone_hit:
        return phone_hit
    unique = list(dict.fromkeys(name_hits))
    return unique[0] if len(unique) == 1 else ""


_OUTBOUND_ERRORS = {
    "CONTACT_NOT_FOUND": "В этом мессенджере нет человека с таким номером",
    "CONTACT_LOOKUP_FAILED": "Канал подключён. MAX не нашёл этот номер — проверьте телефон в сделке",
    "CHANNEL_OFFLINE": "Канал не подключён в Баобабе",
    "INVALID_MESSAGE": "Сообщение пустое или длиннее 4096 символов",
    "ACTION_UNSUPPORTED": "Этот канал не умеет начать переписку по номеру",
    "FORBIDDEN": "Ключу Баобаба не хватает права на отправку",
}


def outbound_error(payload: Any, fallback: str) -> str:
    if not isinstance(payload, dict):
        return fallback
    return _OUTBOUND_ERRORS.get(str(payload.get("error") or "")) or fallback


def route_missing(status: int, payload: Any) -> bool:
    """404/405 без кода приложения: такого адреса нет, сообщение ещё не уходило."""
    if status not in {404, 405}:
        return False
    if not isinstance(payload, dict):
        return True
    code = str(payload.get("error") or "")
    if code in {"NOT_FOUND", "not_found"}:
        return True
    if code:
        return False
    return payload.get("detail") in (None, "", "Not Found", "Method Not Allowed")


_UNDELIVERED_SEND = frozenset({"CONTACT_LOOKUP_FAILED", "ACTION_UNSUPPORTED"})


def messages_route_is_fallback(status: int, payload: Any) -> bool:
    """Второй POST только если /send текст не принял: адреса нет или поиск контакта сорвался."""
    if route_missing(status, payload):
        return True
    if status not in {400, 422, 501} or not isinstance(payload, dict):
        return False
    return str(payload.get("error") or "") in _UNDELIVERED_SEND


def send_accepted(status: int, payload: Any) -> bool:
    if status < 400:
        return True
    if not isinstance(payload, dict):
        return False
    return str(payload.get("error") or "") in {"IDEMPOTENCY_CONFLICT", "IDEMPOTENT_REPLAY"}


def chat_id_from(data: Any) -> str:
    if not isinstance(data, dict):
        return ""
    for key in ("id", "chatId", "chat_id"):
        value = data.get(key)
        if value and not isinstance(value, (dict, list)):
            return str(value)
    for key in ("chat", "dialog", "result", "data"):
        nested = data.get(key)
        if isinstance(nested, dict):
            found = chat_id_from({k: nested.get(k) for k in ("id", "chatId", "chat_id")})
            if found:
                return found
    details = data.get("details") if isinstance(data.get("details"), dict) else {}
    candidates = details.get("candidates") if isinstance(details.get("candidates"), list) else data.get("candidates")
    if isinstance(candidates, list):
        for item in candidates:
            if isinstance(item, dict) and item.get("id"):
                return str(item["id"])
    return ""


def _json_body(resp: httpx.Response) -> Any:
    try:
        return resp.json()
    except ValueError:
        return None


async def _post_json(url: str, key: str, path: str, payload: dict[str, Any]) -> httpx.Response:
    async with httpx.AsyncClient(timeout=30.0) as client:
        return await client.post(
            f"{url}{path}",
            headers={**_headers(key), "Content-Type": "application/json"},
            json=payload,
        )


def _raise_api(resp: httpx.Response, fallback: str) -> None:
    status = resp.status_code if 400 <= resp.status_code < 500 else 502
    raise BaobabError(status, outbound_error(_json_body(resp), fallback))


async def open_dialog(
    url: str,
    key: str,
    *,
    transport: str,
    phone: str,
    title: str,
    company: str = "",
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
    existing = await _find_open_chat(
        url, key, number=number, transport=transport, title=title, company=company, channel_id=channel_id
    )
    if existing:
        return existing
    query = "+" + number
    encoded_channel = quote(channel_id, safe="")
    opened = await _post_json(url, key, f"/channels/{encoded_channel}/chats", {"query": query})
    opened_body = _json_body(opened)
    opened_code = str(opened_body.get("error") or "") if isinstance(opened_body, dict) else ""
    # Тот же адрес, без текста сообщения. Поиск по «+7…» у MAX часто падает,
    # хотя канал подключён — тогда номер уходит цифрами.
    if opened.status_code in {400, 422} and (
        opened_code == "CONTACT_LOOKUP_FAILED" or not _known_messenger_error(opened_body)
    ):
        retry_as = number if opened_code == "CONTACT_LOOKUP_FAILED" else query
        alt = await _post_json(
            url,
            key,
            f"/channels/{encoded_channel}/chats",
            {"query": retry_as, "phone": retry_as, "name": (title or "")[:120]},
        )
        if alt.status_code < 400 or _known_messenger_error(_json_body(alt)):
            opened = alt
    if route_missing(opened.status_code, _json_body(opened)):
        opened = await _post_json(url, key, f"/connections/{encoded_channel}/chats", {"query": query, "phone": query})
    if route_missing(opened.status_code, _json_body(opened)):
        opened = await _post_json(
            url,
            key,
            "/chats",
            {
                "channelId": channel_id,
                "transport": transport,
                "phone": query,
                "query": query,
                "title": (title or query)[:120],
            },
        )
    if opened.status_code >= 400:
        payload = _json_body(opened)
        if isinstance(payload, dict) and str(payload.get("error") or "") == "CONTACT_AMBIGUOUS":
            chat_id = chat_id_from(payload)
            if chat_id:
                return chat_id
        _raise_api(opened, "Не удалось открыть диалог в мессенджере")
    chat_id = chat_id_from(_json_body(opened))
    if not chat_id:
        chat_id = await _find_open_chat(
            url, key, number=number, transport=transport, title=title, company=company, channel_id=channel_id
        )
    if not chat_id:
        raise BaobabError(502, "Мессенджер не вернул диалог")
    return chat_id


def _known_messenger_error(payload: Any) -> bool:
    return isinstance(payload, dict) and str(payload.get("error") or "") in _OUTBOUND_ERRORS


async def _find_open_chat(
    url: str,
    key: str,
    *,
    number: str,
    transport: str,
    title: str,
    company: str,
    channel_id: str,
) -> str:
    chats = await list_chats(url, key)
    found = pick_chat(
        chats, phone=number, transport=transport, title=title, company=company, channel_id=channel_id
    )
    if found:
        return found
    queries = ["+" + number, number] if number else []
    for raw in (title, company):
        folded = _fold_name(raw)
        if len(folded) >= 5:
            queries.append(raw.strip())
    for query in queries:
        try:
            narrowed = await list_chats(url, key, query)
        except BaobabError:
            continue
        found = pick_chat(
            narrowed, phone=number, transport=transport, title=title, company=company, channel_id=channel_id
        )
        if found:
            return found
    return ""


_OFFER_FILE = re.compile(r"/api/v1/desk/crm/files/((?:schet|kp)-\d{4}\.pdf)$")


def offer_pdf_name(file_url: str) -> str:
    """Имя нашего PDF счёта или КП. Чужой адрес не принимаем."""
    text = str(file_url or "").strip().split("?", 1)[0]
    match = _OFFER_FILE.search(text)
    return match.group(1) if match else ""


def attachment_id_from(payload: Any) -> str:
    if not isinstance(payload, dict):
        return ""
    for key in ("id", "attachmentId", "attachment_id", "uploadId", "fileId", "file_id"):
        value = payload.get(key)
        if value and not isinstance(value, (dict, list)):
            return str(value)[:80]
    message = payload.get("message")
    if isinstance(message, dict):
        rows = message.get("attachments")
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            found = attachment_id_from(rows[0])
            if found:
                return found
    for key in ("attachment", "file", "upload", "data", "result"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            found = attachment_id_from(nested)
            if found:
                return found
    return ""


def request_token(request_id: str) -> str:
    """requestId / X-Request-Id: 8–76 символов, буквы, цифры, дефис или подчёркивание."""
    token = "".join(ch for ch in str(request_id or "") if ch.isalnum() or ch in "-_")[:76]
    if len(token) >= 8:
        return token
    return (token + "-outbound")[:76]


def send_payload(text: str, request_id: str = "", attachment_id: str = "") -> dict[str, Any]:
    """Текст. Вложение — только массивом attachmentIds; одиночный attachmentId Баобаб игнорирует."""
    body: dict[str, Any] = {"text": text}
    token = request_token(request_id)
    if token:
        body["requestId"] = token
    file_id = str(attachment_id or "").strip()
    if file_id:
        body["attachmentIds"] = [file_id[:80]]
    return body


def files_url(base_url: str, chat_id: str) -> str:
    """Один запрос: PDF и подпись. JSON сюда не принимают."""
    encoded = quote(str(chat_id), safe="")
    root = str(base_url or "").rstrip("/")
    return f"{root}/chats/{encoded}/files"


def _pdf_name(filename: str) -> str:
    name = str(filename or "document.pdf").replace("\\", "/").split("/")[-1].strip() or "document.pdf"
    if not name.lower().endswith(".pdf"):
        name = f"{name}.pdf"
    return name[:180]


def _upload_failure(resp: httpx.Response) -> str:
    payload = _json_body(resp)
    hint = ""
    if isinstance(payload, dict):
        raw = payload.get("error") or payload.get("detail") or ""
        if isinstance(raw, str):
            hint = " ".join(raw.split())[:80]
    if hint:
        return f"Не удалось приложить PDF ({resp.status_code}, {hint})"
    return f"Не удалось приложить PDF ({resp.status_code})"


async def send_pdf(
    url: str,
    key: str,
    chat_id: str,
    text: str,
    request_id: str,
    filename: str,
    data: bytes,
) -> None:
    """Вариант 1 из контракта Баобаба: POST /files — PDF и подпись одним запросом, без второго /send."""
    if not data or len(data) > 64 * 1024 * 1024:
        raise BaobabError(400, "Файл счёта пустой или слишком большой")
    name = _pdf_name(filename)
    caption = str(text or "").strip()[:1024]
    token = request_token(request_id)
    # Только Bearer. JSON и X-Api-Key этому адресу не нужны.
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            files_url(url, chat_id),
            headers={
                "Authorization": f"Bearer {key}",
                "Accept": "application/json",
                "Content-Type": "application/octet-stream",
                "Content-Length": str(len(data)),
                "X-File-Name": quote(name, safe=""),
                "X-File-Type": "application/pdf",
                "X-Request-Id": token,
                "X-Caption": quote(caption, safe=""),
            },
            content=data,
        )
    payload = _json_body(resp)
    if send_accepted(resp.status_code, payload):
        return
    _raise_api(resp, _upload_failure(resp))


async def send_message(
    url: str,
    key: str,
    chat_id: str,
    text: str,
    request_id: str = "",
    attachment_id: str = "",
) -> None:
    """Исходящее в уже открытый диалог. /send есть не у всех каналов — MAX пишет через /messages."""
    body = send_payload(text, request_id, attachment_id)
    encoded = quote(str(chat_id), safe="")
    resp = await _post_json(url, key, f"/chats/{encoded}/send", body)
    payload = _json_body(resp)
    if send_accepted(resp.status_code, payload):
        return
    if messages_route_is_fallback(resp.status_code, payload):
        alt = await _post_json(url, key, f"/chats/{encoded}/messages", body)
        alt_payload = _json_body(alt)
        if send_accepted(alt.status_code, alt_payload):
            return
        if not route_missing(alt.status_code, alt_payload):
            resp = alt
    _raise_api(resp, "Не удалось отправить сообщение")


_GROUP_ERRORS = {
    "INVALID_GROUP": "Укажите название и от 1 до 50 участников",
    "INVALID_GROUP_MEMBER": "Мессенджер не принял одного из участников",
    "GROUP_LOOKUP_EXPIRED": "Поиск участника устарел. Создайте группу ещё раз",
    "GROUP_REJECTED": "Мессенджер не создал группу. Проверьте участников",
    "CONTACT_NOT_FOUND": "В этом мессенджере нет человека с таким номером",
    "CONTACT_LOOKUP_FAILED": "Не удалось проверить номер в мессенджере",
    "GROUP_UNKNOWN": "Создание группы ещё не подтверждено",
    "CHANNEL_OFFLINE": "Канал не подключён в Баобабе",
    "FORBIDDEN": "Баобаб не дал создать группу: у ключа CRM нет права на группы. Это право выдаёт администратор компании в Баобабе",
    "ACTION_UNSUPPORTED": "Этот канал не умеет создавать группы",
    "IDEMPOTENCY_CONFLICT": "Такой запрос на группу уже был с другими данными",
}


def group_error(payload: Any, fallback: str) -> str:
    if not isinstance(payload, dict):
        return fallback
    code = str(payload.get("error") or "")
    mapped = _GROUP_ERRORS.get(code) or outbound_error(payload, "")
    if mapped:
        return mapped
    blob = " ".join(str(payload.get(key) or "") for key in ("message", "detail", "error")).lower()
    if "прав" in blob or "forbidden" in blob or "permission" in blob:
        return _GROUP_ERRORS["FORBIDDEN"]
    return fallback


def group_route_retry(status: int, payload: Any) -> bool:
    """Канальный адрес групп иногда отвечает отказом, рабочий путь Баобаба — connections."""
    if route_missing(status, payload):
        return True
    if status in {401, 403}:
        return True
    code = str(payload.get("error") or "") if isinstance(payload, dict) else ""
    return code == "FORBIDDEN"


def member_phone(member: dict[str, Any]) -> str:
    """Номер участника группы: поле phone или цифры WhatsApp-адреса."""
    direct = phone_key(str(member.get("phone") or ""))
    if direct:
        return direct
    peer = str(member.get("peer") or "")
    if peer.endswith("@s.whatsapp.net"):
        return phone_key(peer.split("@", 1)[0])
    return phone_key(peer)


def pick_group_member(members: list[dict[str, Any]], phone: str) -> dict[str, str] | None:
    """Участник с тем же номером. peer нужен Баобабу при создании группы."""
    needle = phone_key(phone)
    if not needle:
        return None
    tail = needle[-10:]
    for member in members:
        if not isinstance(member, dict):
            continue
        peer = str(member.get("peer") or "").strip()
        if not peer:
            continue
        found = member_phone(member)
        blob = "".join(ch for ch in f"{member.get('phone') or ''} {peer}" if ch.isdigit())
        if found == needle or (tail and tail in blob):
            item = {"peer": peer[:180]}
            member_id = str(member.get("id") or "").strip()
            if member_id:
                item["id"] = member_id[:80]
            title = str(member.get("title") or member.get("name") or "").strip()
            if title:
                item["title"] = title[:120]
            return item
    return None


def _raise_group(resp: httpx.Response, fallback: str) -> None:
    status = resp.status_code if 400 <= resp.status_code < 500 else 502
    raise BaobabError(status, group_error(_json_body(resp), fallback))


async def _group_post(url: str, key: str, channel_id: str, suffix: str, payload: dict[str, Any]) -> httpx.Response:
    encoded = quote(str(channel_id), safe="")
    last: httpx.Response | None = None
    for prefix in ("channels", "connections"):
        resp = await _post_json(url, key, f"/{prefix}/{encoded}/groups{suffix}", payload)
        last = resp
        if not group_route_retry(resp.status_code, _json_body(resp)):
            return resp
    if last is None:
        raise BaobabError(502, "Баобаб не ответил")
    return last


async def search_group_members(
    url: str,
    key: str,
    channel_id: str,
    query: str,
    *,
    remote: bool = True,
) -> list[dict[str, Any]]:
    """Найти человека в аккаунте мессенджера по имени или телефону."""
    resp = await _group_post(url, key, channel_id, "/members", {"query": str(query or "")[:100], "remote": bool(remote)})
    if resp.status_code >= 400:
        _raise_group(resp, "Не удалось найти участника в мессенджере")
    data = _json_body(resp)
    rows = data.get("members") if isinstance(data, dict) else data
    return [row for row in rows or [] if isinstance(row, dict)]


async def create_group(
    url: str,
    key: str,
    channel_id: str,
    *,
    title: str,
    request_id: str,
    members: list[dict[str, str]],
) -> dict[str, Any]:
    """Создать группу. Тот же requestId проверяет уже начатое создание."""
    body = {
        "title": str(title or "").strip()[:100],
        "requestId": request_token(request_id),
        "members": [{"peer": item["peer"], **({"id": item["id"]} if item.get("id") else {})} for item in members],
    }
    resp = await _group_post(url, key, channel_id, "", body)
    payload = _json_body(resp)
    if resp.status_code < 400 and isinstance(payload, dict) and chat_id_from(payload):
        return payload
    code = str(payload.get("error") or "") if isinstance(payload, dict) else ""
    if resp.status_code >= 400 and code != "GROUP_UNKNOWN" and not route_missing(resp.status_code, payload):
        _raise_group(resp, "Не удалось создать группу")
    checked = await _group_post(url, key, channel_id, "/status", {"requestId": request_token(request_id)})
    checked_body = _json_body(checked)
    if checked.status_code < 400 and isinstance(checked_body, dict) and chat_id_from(checked_body):
        return checked_body
    if resp.status_code >= 400:
        _raise_group(resp, "Не удалось создать группу")
    _raise_group(checked, "Баобаб не вернул созданную группу")
    return {}


def channel_can_group(item: dict[str, Any]) -> bool:
    transport = str(item.get("transport") or "")
    if transport not in {"whatsapp", "telegram", "max"}:
        return False
    if str(item.get("status") or "") != "connected":
        return False
    flag = item.get("canCreateGroups")
    perms = item.get("permissions") if isinstance(item.get("permissions"), dict) else {}
    if flag is None:
        flag = perms.get("canCreateGroups", perms.get("groups"))
    if flag is False:
        return False
    return True
