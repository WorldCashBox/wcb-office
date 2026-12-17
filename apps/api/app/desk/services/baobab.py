"""Клиент Baobab: каналы Telegram, MAX и WhatsApp."""

from __future__ import annotations

import base64
import ipaddress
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


async def list_chats(url: str, key: str, query: str = "") -> list[dict[str, Any]]:
    path = "/chats"
    if query:
        path += "?query=" + quote(query)
    data = await _get(url, key, path)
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
    for key in ("attachment", "file", "upload", "data", "result"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            found = attachment_id_from(nested)
            if found:
                return found
    return ""


def send_payload(text: str, request_id: str = "", attachment_id: str = "") -> dict[str, Any]:
    """Текст и, если есть, уже загруженный файл — одним сообщением."""
    body: dict[str, Any] = {"text": text}
    token = "".join(ch for ch in str(request_id or "") if ch.isalnum())[:64]
    if token:
        body["requestId"] = token
    file_id = str(attachment_id or "").strip()
    if file_id:
        body["attachmentId"] = file_id[:80]
    return body


def upload_paths(chat_id: str) -> list[str]:
    """Адреса загрузки на том же /v1, что и текст. /upload может не быть — пробуем соседние."""
    encoded = quote(str(chat_id), safe="")
    return [
        f"/chats/{encoded}/files",
        f"/chats/{encoded}/upload",
        f"/chats/{encoded}/attachments",
        "/attachments",
    ]


def upload_url(base_url: str, chat_id: str) -> str:
    """Первый адрес загрузки на /v1."""
    root = str(base_url or "").rstrip("/")
    return f"{root}{upload_paths(chat_id)[0]}"


def caption_without_file(messages: list[Any], text: str) -> bool:
    """Последнее исходящее совпало с подписью и пришло без вложения."""
    outs = [item for item in messages if isinstance(item, dict) and item.get("direction") == "out"]
    if not outs:
        return False
    stamped = [item for item in outs if item.get("createdAt") or item.get("timestamp")]
    item = max(stamped, key=lambda row: str(row.get("createdAt") or row.get("timestamp"))) if stamped else outs[-1]
    if str(item.get("text") or "").strip() != str(text or "").strip():
        return False
    rows = item.get("attachments")
    return not (isinstance(rows, list) and any(isinstance(row, dict) for row in rows))


def _pdf_name(filename: str) -> str:
    name = str(filename or "document.pdf").replace("\\", "/").split("/")[-1].strip() or "document.pdf"
    if not name.lower().endswith(".pdf"):
        name = f"{name}.pdf"
    return name[:180]


async def _file_arrived(url: str, key: str, chat_id: str, text: str) -> None:
    try:
        messages = await list_messages(url, key, chat_id)
    except BaobabError:
        return
    if caption_without_file(messages, text):
        raise BaobabError(502, "Мессенджер отправил текст без файла")


def _upload_id(resp: httpx.Response) -> str:
    if resp.status_code >= 400:
        return ""
    return attachment_id_from(_json_body(resp))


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


def upload_payload(filename: str, data: bytes) -> dict[str, Any]:
    """Основная JSON-форма: camelCase, как у остального /v1."""
    return {
        "fileName": _pdf_name(filename),
        "mimeType": "application/pdf",
        "content": base64.b64encode(data).decode("ascii"),
    }


def upload_bodies(filename: str, data: bytes) -> list[dict[str, Any]]:
    name = _pdf_name(filename)
    encoded = base64.b64encode(data).decode("ascii")
    return [
        {"fileName": name, "mimeType": "application/pdf", "content": encoded},
        {"filename": name, "content": encoded},
        {"filename": name, "mimeType": "application/pdf", "content": encoded},
        {"name": name, "contentType": "application/pdf", "content": encoded},
        {"fileName": name, "mime": "application/pdf", "data": encoded},
    ]


def _upload_try_next(resp: httpx.Response) -> bool:
    """Адрес или форма тела не подошли — можно пробовать следующий вариант."""
    if _upload_id(resp):
        return False
    payload = _json_body(resp)
    code = str(payload.get("error") or "") if isinstance(payload, dict) else ""
    if code in {"INVALID_ATTACHMENT", "ATTACHMENT_TOO_LARGE", "FORBIDDEN", "BODY_TOO_LARGE"}:
        return False
    if resp.status_code in {401, 403, 413}:
        return False
    if resp.status_code in {404, 405, 415, 422}:
        return True
    if code in {"NOT_FOUND", "JSON_REQUIRED", "INVALID_PARAMS"}:
        return True
    return resp.status_code == 400


async def upload_file(
    url: str,
    key: str,
    chat_id: str,
    filename: str,
    data: bytes,
) -> str:
    """Залить PDF JSON-ом на /v1 и вернуть id для обычного /send."""
    if not data or len(data) > 20 * 1024 * 1024:
        raise BaobabError(400, "Файл счёта пустой или слишком большой")
    notes: list[str] = []
    last: httpx.Response | None = None
    for path in upload_paths(chat_id):
        label = path.rstrip("/").rsplit("/", 1)[-1] or "file"
        for body in upload_bodies(filename, data):
            resp = await _post_json(url, key, path, body)
            found = _upload_id(resp)
            if found:
                return found
            last = resp
            notes.append(f"{label} {resp.status_code}")
            if not _upload_try_next(resp):
                _raise_api(resp, _upload_failure(resp))
            # Один 404 на адрес — остальные формы тела туда же не пойдут.
            if resp.status_code in {404, 405}:
                break
    if last is not None and last.status_code >= 400:
        detail = "Не удалось приложить PDF (" + ", ".join(notes[-4:]) + ")"
        raise BaobabError(last.status_code if 400 <= last.status_code < 500 else 502, detail[:170])
    raise BaobabError(502, "Мессенджер не принял файл")


async def send_pdf(
    url: str,
    key: str,
    chat_id: str,
    text: str,
    request_id: str,
    filename: str,
    data: bytes,
) -> None:
    """Сначала id файла на /v1, затем то же сообщение, что и обычный текст."""
    attachment_id = await upload_file(url, key, chat_id, filename, data)
    await send_message(url, key, chat_id, text, request_id=request_id, attachment_id=attachment_id)
    await _file_arrived(url, key, chat_id, text)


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
