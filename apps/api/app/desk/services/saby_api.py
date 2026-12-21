"""Клиент JSON-RPC Saby: auth + документы/сообщения по ИНН контрагента."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

from app.desk.config import get_settings
from app.services.sync_http import sync_tls_context

log = logging.getLogger("office.desk.saby_api")

AUTH_URL = "https://online.sbis.ru/oauth/service/"
AUTH_LOGIN_URL = "https://online.sbis.ru/auth/service/"
RPC_URL = "https://online.sbis.ru/service/?srv=1"

# Тип Saby → kind в нашей истории
DOC_KINDS: tuple[tuple[str, str], ...] = (
    ("СчетИсх", "invoice"),
    ("СчетВх", "invoice_in"),
    ("ДокОтгрИсх", "realization"),
    ("ДокОтгрВх", "realization_in"),
    ("КоррИсх", "correspondence_out"),
    ("КоррВх", "correspondence_in"),
    # В ленте клиента «Настройка РМК» и т.п. — это документы типа «Наряд», не СлужЗап.
    ("Наряд", "task"),
    ("СлужЗап", "task"),
    ("ДоговорДок", "contract"),
    ("ЗаказИсх", "order"),
    ("ЗаказВх", "order_in"),
    ("АктСверкиДок", "reconciliation"),
    ("SimpleDoc", "other"),
)

# Задачи в Saby живут не в СписокДокументов, а в API3.TaskList.
TASK_LIST_TYPES: tuple[str, ...] = ("Выполненные", "Мои", "ОтМеня", "Нераспределенные")
EVENT_REGISTRIES: tuple[str, ...] = ("Отправленные", "Входящие")

KIND_LABELS: dict[str, str] = {
    "invoice": "Счета",
    "invoice_in": "Счета входящие",
    "realization": "Реализации",
    "realization_in": "Поступления",
    "correspondence_out": "Переписка исходящая",
    "correspondence_in": "Переписка входящая",
    "task": "Наряды / задачи",
    "contract": "Договоры",
    "order": "Заказы",
    "order_in": "Заказы входящие",
    "reconciliation": "Акты сверки",
    "other": "Прочее",
    "message": "Сообщения",
}

# Обсуждения сотрудников живут в нарядах; ЭДО-письма (Корр*) в карточке не показываем.
_MESSAGE_KINDS = {"task"}
_PAGE = 100
_MAX_PAGES = 50
# Stored card history is loaded back on every later sync. Keep the newest slice.
_MAX_STORED_HISTORY = 400
# Deal watch only needs recent invoices and outgoing realizations.
_DEAL_DOC_PAGES = 5
_MAX_MESSAGES_PER_DOC = 40
# Во время sync только свежие наряды (иначе таймаут шлюза и откат к старому кэшу).
_MAX_MESSAGE_DOCS = 20

_token: str | None = None
_session_id: str | None = None
_auth_lock = asyncio.Lock()


class SabyNotConfigured(RuntimeError):
    """Нет сервисных ключей и нет логина/пароля."""


class SabyApiError(RuntimeError):
    def __init__(self, message: str, *, details: Any = None):
        super().__init__(message)
        self.details = details


def normalize_inn(raw: str) -> str:
    return "".join(ch for ch in str(raw or "") if ch.isdigit())


def is_configured() -> bool:
    s = get_settings()
    if s.sbis_app_client_id and s.sbis_app_secret and s.sbis_secret_key:
        return True
    if s.sbis_login and s.sbis_password:
        return True
    return False


def auth_mode() -> str:
    s = get_settings()
    if s.sbis_app_client_id and s.sbis_app_secret and s.sbis_secret_key:
        return "service"
    if s.sbis_login and s.sbis_password:
        return "login"
    return "none"


def _counterparty_filter(inn: str) -> dict[str, Any]:
    if len(inn) == 12:
        return {"СвФЛ": {"ИНН": inn}}
    return {"СвЮЛ": {"ИНН": inn}}


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return ""
    return str(value).strip()


def _state_name(doc: dict[str, Any]) -> str:
    state = doc.get("Состояние")
    if isinstance(state, dict):
        return _text(state.get("Название") or state.get("Код"))
    return _text(state)


def _doc_inn(doc: dict[str, Any]) -> str:
    party = doc.get("Контрагент")
    if not isinstance(party, dict):
        return ""
    for key in ("СвЮЛ", "СвФЛ"):
        block = party.get(key)
        if isinstance(block, dict):
            inn = normalize_inn(_text(block.get("ИНН")))
            if inn:
                return inn
    return ""


def _doc_party_name(doc: dict[str, Any]) -> str:
    party = doc.get("Контрагент")
    if not isinstance(party, dict):
        return ""
    for key in ("СвЮЛ", "СвФЛ"):
        block = party.get(key)
        if not isinstance(block, dict):
            continue
        name = _text(block.get("Название") or block.get("Наименование"))
        if name:
            return name
        fio = " ".join(
            part
            for part in (
                _text(block.get("Фамилия")),
                _text(block.get("Имя")),
                _text(block.get("Отчество")),
            )
            if part
        ).strip()
        if fio:
            return fio
    return _text(party.get("Название") or party.get("Наименование"))


def _reglament_name(doc: dict[str, Any]) -> str:
    reg = doc.get("Регламент")
    if isinstance(reg, dict):
        return _text(reg.get("Название"))
    return _text(reg)


def _guid_from_link(link: str) -> str:
    if not link:
        return ""
    try:
        qs = parse_qs(urlparse(link).query)
    except Exception:  # noqa: BLE001
        return ""
    for key in ("guid", "id", "object"):
        vals = qs.get(key) or []
        if vals and _text(vals[0]):
            return _text(vals[0])
    return ""


def _doc_title(doc: dict[str, Any]) -> str:
    # В Saby у нарядов «Название» = «Наряд № …», смысловое имя — в Регламент.
    reg = _reglament_name(doc)
    raw = _text(doc.get("Название"))
    if reg:
        return reg
    return raw


def _recordset_rows(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [row for row in payload if isinstance(row, dict)]
    if not isinstance(payload, dict):
        return []
    rows = payload.get("d")
    schema = payload.get("s")
    if isinstance(rows, list) and isinstance(schema, list) and schema:
        names = [_text(col.get("n")) for col in schema if isinstance(col, dict)]
        out: list[dict[str, Any]] = []
        for row in rows:
            if isinstance(row, dict):
                out.append(row)
            elif isinstance(row, list):
                out.append({names[i]: row[i] for i in range(min(len(names), len(row))) if names[i]})
        return out
    for key in ("result", "messages", "Запись"):
        if isinstance(payload.get(key), list):
            return [row for row in payload[key] if isinstance(row, dict)]
    return []


def _unwrap_record(value: Any) -> Any:
    if isinstance(value, dict) and "d" in value and isinstance(value.get("d"), (dict, list)):
        return value["d"]
    return value


def _sbis_record(data: dict[str, Any]) -> dict[str, Any]:
    # DocumentMessage.* ждёт Filter/Pagination в протоколе записи (d/s).
    return {"d": data, "s": {key: "Строка" for key in data}, "_type": "record"}


def normalize_document(doc: dict[str, Any], *, kind: str, doc_type: str) -> dict[str, Any]:
    saby_id = _text(doc.get("Идентификатор"))
    link = _text(doc.get("СсылкаДляНашаОрганизация") or doc.get("СсылкаНаАрхив"))
    dialog_id = _guid_from_link(link)
    reglament = _reglament_name(doc)
    note = _text(doc.get("Примечание"))
    return {
        "saby_id": saby_id,
        "dialog_id": dialog_id,
        "kind": kind,
        "kind_label": KIND_LABELS.get(kind, kind),
        "type": _text(doc.get("Тип") or doc_type),
        "number": _text(doc.get("Номер")),
        "date": _text(doc.get("Дата") or doc.get("ДатаВремяСоздания")),
        "created_at": _text(doc.get("ДатаВремяСоздания")),
        "sum": _text(doc.get("Сумма")),
        "title": _doc_title(doc),
        "reglament": reglament,
        "note": note,
        # Saby в API часто режет Примечание ~100 символов с «...».
        "note_truncated": ("..." in note) or len(note) >= 100,
        "state": _state_name(doc),
        "direction": _text(doc.get("Направление")),
        "link": link,
        "counterparty_inn": _doc_inn(doc),
        "counterparty_name": _doc_party_name(doc),
        "messages": [],
    }


def _flatten_jsonml(node: Any) -> str:
    if node is None:
        return ""
    if isinstance(node, str):
        return node
    if isinstance(node, (int, float, bool)):
        return ""
    if isinstance(node, list):
        if not node:
            return ""
        # JsonML: [tag, {attrs}?, ...children]
        if isinstance(node[0], str):
            start = 1
            if len(node) > 1 and isinstance(node[1], dict):
                start = 2
            parts = [_flatten_jsonml(x) for x in node[start:]]
            return " ".join(p for p in parts if p).strip()
        return " ".join(p for p in (_flatten_jsonml(x) for x in node) if p).strip()
    if isinstance(node, dict):
        for key in ("treeMessageText", "text_model", "text", "d"):
            if key in node:
                got = _flatten_jsonml(node.get(key))
                if got:
                    return got
        return ""
    return ""


def _normalize_files(raw_files: Any) -> tuple[list[dict[str, Any]], str]:
    files: list[dict[str, Any]] = []
    author = ""
    rows: list[Any]
    if isinstance(raw_files, dict):
        rows = _recordset_rows(raw_files)
    elif isinstance(raw_files, list):
        rows = raw_files
    else:
        rows = []
    for f in rows:
        if not isinstance(f, dict):
            continue
        name = _text(f.get("fileName") or f.get("title") or f.get("name"))
        files.append(
            {
                "name": name,
                "size": f.get("size") or f.get("lastRedactionSize"),
                "id": _text(f.get("attachId") or f.get("msgFileId") or f.get("uuid")),
            }
        )
        if not author:
            author = _text(f.get("responsibleName") or f.get("editorName") or f.get("Owner"))
    return files, author


def _person_fio(sender: Any) -> str:
    data = _unwrap_record(sender) if isinstance(sender, dict) else {}
    if not isinstance(data, dict):
        return ""
    parts = [_text(data.get(key)) for key in ("Фамилия", "Имя", "Отчество")]
    return " ".join(part for part in parts if part).strip()


def normalize_message(row: dict[str, Any]) -> dict[str, Any]:
    raw_model = row.get("model") if isinstance(row.get("model"), dict) else row
    model = _unwrap_record(raw_model) if isinstance(raw_model, dict) else {}
    if not isinstance(model, dict):
        model = {}
    text = _flatten_jsonml(model.get("treeMessageText") or model.get("text_model"))
    if not text:
        text = _text(row.get("text") or model.get("text") or model.get("forwardText"))
    if not text and _text(model.get("typeMsg")) == "dialog_invite":
        text = "Приглашение к диалогу"
    files, file_author = _normalize_files(model.get("files") if model else row.get("files"))
    author = _person_fio(row.get("sender")) or file_author
    return {
        "id": _text(row.get("message") or model.get("uuid")),
        "datetime": _text(row.get("datetime") or model.get("dateSend") or model.get("timestamp")),
        "from": author,
        "text": text[:4000],
        "files": files,
    }


async def _fetch_service_auth(client: httpx.AsyncClient) -> tuple[str, str | None]:
    s = get_settings()
    response = await client.post(
        AUTH_URL,
        json={
            "app_client_id": s.sbis_app_client_id,
            "app_secret": s.sbis_app_secret,
            "secret_key": s.sbis_secret_key,
        },
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    response.raise_for_status()
    payload = response.json()
    token = payload.get("token") or payload.get("access_token")
    if not token:
        raise SabyApiError("Saby OAuth не вернул token", details=payload)
    sid = payload.get("sid") or payload.get("session_id") or None
    return str(token), (str(sid) if sid else None)


async def _fetch_login_session(client: httpx.AsyncClient) -> str:
    s = get_settings()
    params: dict[str, Any] = {"Логин": s.sbis_login, "Пароль": s.sbis_password}
    if s.sbis_account:
        params["НомерАккаунта"] = s.sbis_account
    response = await client.post(
        AUTH_LOGIN_URL,
        json={"jsonrpc": "2.0", "method": "СБИС.Аутентифицировать", "params": {"Параметр": params}, "id": 1},
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("error"):
        raise SabyApiError("Ошибка входа в Saby", details=payload["error"])
    sid = payload.get("result")
    if not sid:
        raise SabyApiError("Saby не вернул SessionID", details=payload)
    return str(sid)


def _auth_headers() -> dict[str, str]:
    if _token:
        headers = {"X-SBISAccessToken": _token}
        if _session_id:
            headers["X-SBISSessionID"] = _session_id
            headers["Cookie"] = f"sid={_session_id}"
        return headers
    if _session_id:
        return {"X-SBISSessionID": _session_id, "Cookie": f"sid={_session_id}"}
    return {}


async def http_auth_headers(client: httpx.AsyncClient, *, force: bool = False) -> dict[str, str]:
    """Заголовки для REST api.sbis.ru (Retail) и JSON-RPC online.sbis.ru."""
    headers = await _ensure_auth(client, force=force)
    if _token:
        headers.setdefault("Authorization", f"Bearer {_token}")
    return headers


async def _ensure_auth(client: httpx.AsyncClient, *, force: bool = False) -> dict[str, str]:
    global _token, _session_id
    async with _auth_lock:
        if not force:
            cached = _auth_headers()
            if cached:
                return cached
        if not is_configured():
            raise SabyNotConfigured(
                "Saby API не настроен: задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
                "или SBIS_LOGIN/SBIS_PASSWORD на сервере"
            )
        mode = auth_mode()
        if mode == "service":
            _token, sid = await _fetch_service_auth(client)
            _session_id = sid
            return _auth_headers()
        _session_id = await _fetch_login_session(client)
        _token = None
        return _auth_headers()


_rpc_client: ContextVar[httpx.AsyncClient | None] = ContextVar("saby_rpc_client", default=None)


@asynccontextmanager
async def rpc_session():
    """Share connections only inside this import. Standalone calls still own their client."""
    current = _rpc_client.get()
    if current is not None and not current.is_closed:
        yield current
        return
    async with httpx.AsyncClient(timeout=45.0, verify=sync_tls_context()) as client:
        token = _rpc_client.set(client)
        try:
            yield client
        finally:
            _rpc_client.reset(token)


async def rpc(method: str, params: dict[str, Any] | None = None, *, retry_auth: bool = True) -> Any:
    body = {"jsonrpc": "2.0", "method": method, "params": params or {}, "id": 1}
    async with rpc_session() as client:
        headers = {
            "Content-Type": "application/json-rpc; charset=utf-8",
            "User-Agent": "WCB-Office-CRM/1.0",
        }
        headers.update(await _ensure_auth(client))
        response = await client.post(RPC_URL, json=body, headers=headers)
        if response.status_code == 401 and retry_auth:
            headers.update(await _ensure_auth(client, force=True))
            response = await client.post(RPC_URL, json=body, headers=headers)
        if response.status_code >= 400:
            raise SabyApiError(f"HTTP {response.status_code} от Saby", details=response.text[:500])
        payload = response.json()
        if payload.get("error"):
            err = payload["error"]
            msg = err.get("message") if isinstance(err, dict) else str(err)
            raise SabyApiError(str(msg or "Ошибка Saby RPC"), details=err)
        return payload.get("result")


def _extract_docs(result: Any) -> list[dict[str, Any]]:
    if isinstance(result, list):
        return [row for row in result if isinstance(row, dict)]
    if not isinstance(result, dict):
        return []
    docs = result.get("Документ")
    if isinstance(docs, list):
        return [row for row in docs if isinstance(row, dict)]
    registry = result.get("Реестр")
    if isinstance(registry, list):
        out: list[dict[str, Any]] = []
        for row in registry:
            if not isinstance(row, dict):
                continue
            doc = row.get("Документ") if isinstance(row.get("Документ"), dict) else row
            if isinstance(doc, dict):
                out.append(doc)
        return out
    return []


def _party_filters(inn: str) -> list[dict[str, Any]]:
    """Несколько форм фильтра контрагента — у задач и писем форматы отличаются."""
    base = _counterparty_filter(inn)
    flat = {"ИНН": inn}
    variants = [base, flat]
    if len(inn) == 10:
        variants.append({"СвЮЛ": {"ИНН": inn, "КПП": ""}})
    else:
        variants.append({"СвФЛ": {"ИНН": inn, "КодФилиала": ""}})
    # уникальные по json-ключу
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for item in variants:
        key = str(item)
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
    return out


async def list_documents_by_inn(inn: str, doc_type: str, *, max_pages: int | None = None) -> list[dict[str, Any]]:
    inn = normalize_inn(inn)
    if len(inn) not in (10, 12):
        return []
    out: list[dict[str, Any]] = []
    pages = _MAX_PAGES if max_pages is None else max(1, min(int(max_pages), _MAX_PAGES))
    for page in range(pages):
        result = await rpc(
            "СБИС.СписокДокументов",
            {
                "Фильтр": {
                    "Тип": doc_type,
                    "Контрагент": _counterparty_filter(inn),
                    "Навигация": {"РазмерСтраницы": str(_PAGE), "Страница": str(page)},
                }
            },
        )
        docs = _extract_docs(result)
        if not docs:
            break
        out.extend(docs)
        if len(docs) < _PAGE:
            break
        await asyncio.sleep(0.15)
    return out


async def list_tasks_by_inn(inn: str) -> list[dict[str, Any]]:
    """Задачи по контрагенту через API3.TaskList (Мои/ОтМеня/Выполненные/…)."""
    inn = normalize_inn(inn)
    if len(inn) not in (10, 12):
        return []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for list_type in TASK_LIST_TYPES:
        got_any = False
        for party in _party_filters(inn):
            page_got = False
            for page in range(min(_MAX_PAGES, 20)):
                try:
                    result = await rpc(
                        "API3.TaskList",
                        {
                            "Фильтр": {
                                "Тип": list_type,
                                "Контрагент": party,
                                "Навигация": {"РазмерСтраницы": 100, "Страница": page},
                            }
                        },
                    )
                except SabyApiError as exc:
                    log.info("API3.TaskList %s skip: %s", list_type, exc)
                    break
                docs = _extract_docs(result)
                if not docs:
                    break
                page_got = True
                got_any = True
                for doc in docs:
                    sid = _text(doc.get("Идентификатор") or doc.get("ИдСБИС") or doc.get("ИдСбис"))
                    if not sid or sid in seen:
                        continue
                    party_inn = _doc_inn(doc)
                    if party_inn and party_inn != inn:
                        continue
                    seen.add(sid)
                    if not doc.get("Тип"):
                        doc = {**doc, "Тип": "СлужЗап"}
                    out.append(doc)
                nav = result.get("Навигация") if isinstance(result, dict) else None
                more = False
                if isinstance(nav, dict):
                    more = str(nav.get("ЕстьЕще") or "").lower() in {"true", "1", "да", "yes"}
                if not more and len(docs) < 100:
                    break
                await asyncio.sleep(0.12)
            if page_got:
                break  # этот Тип уже отдал данные с одним форматом контрагента
        if got_any:
            await asyncio.sleep(0.08)
    return out


async def list_event_docs_by_inn(inn: str) -> list[tuple[str, dict[str, Any]]]:
    """Письма/корреспонденция из входящих и отправленных по событиям."""
    inn = normalize_inn(inn)
    if len(inn) not in (10, 12):
        return []
    out: list[tuple[str, dict[str, Any]]] = []
    seen: set[str] = set()
    attachment_types = (None, "КоррИсх", "КоррВх", "ПисьмоЭДО")
    for registry in EVENT_REGISTRIES:
        for attach in attachment_types:
            for page in range(min(_MAX_PAGES, 15)):
                filt: dict[str, Any] = {
                    "ТипРеестра": registry,
                    "Контрагент": _counterparty_filter(inn),
                    "Навигация": {"РазмерСтраницы": str(_PAGE), "Страница": str(page)},
                }
                if attach:
                    filt["ТипВложения"] = attach
                try:
                    result = await rpc("СБИС.СписокДокументовПоСобытиям", {"Фильтр": filt})
                except SabyApiError as exc:
                    log.info("СписокДокументовПоСобытиям %s skip: %s", registry, exc)
                    break
                docs = _extract_docs(result)
                if not docs:
                    break
                for doc in docs:
                    sid = _text(doc.get("Идентификатор"))
                    if not sid or sid in seen:
                        continue
                    party_inn = _doc_inn(doc)
                    if party_inn and party_inn != inn:
                        continue
                    seen.add(sid)
                    dtype = _text(doc.get("Тип") or attach or "")
                    if dtype in {"КоррИсх", "ПисьмоЭДО"} or registry == "Отправленные":
                        kind = "correspondence_out"
                    elif dtype == "КоррВх" or registry == "Входящие":
                        kind = "correspondence_in"
                    else:
                        kind = "other"
                    out.append((kind, doc))
                if len(docs) < _PAGE:
                    break
                await asyncio.sleep(0.12)
            # если без ТипВложения уже нашли письма — не дублируем узкими фильтрами
            if not attach and any(1 for k, _ in out if k.startswith("correspondence")):
                break
    return out


async def list_document_messages(document_id: str) -> list[dict[str, Any]]:
    if not document_id:
        return []
    try:
        result = await rpc(
            "DocumentMessage.List",
            {
                "Filter": _sbis_record({"document": document_id, "order": "asc"}),
                "Sorting": None,
                "Pagination": _sbis_record(
                    {"РазмерСтраницы": _MAX_MESSAGES_PER_DOC, "Страница": 0}
                ),
                "ExtraFields": ["model", "sender"],
            },
        )
    except SabyApiError as exc:
        log.info("DocumentMessage.List skip %s: %s", document_id, exc)
        return []
    out = []
    for row in _recordset_rows(result):
        msg = normalize_message(row)
        if msg.get("id") or msg.get("text") or msg.get("files") or msg.get("from"):
            out.append(msg)
    return out


async def list_item_messages(item: dict[str, Any]) -> list[dict[str, Any]]:
    """Обсуждения в Saby привязаны к guid из opendoc-ссылки, не к Идентификатор документа."""
    candidates: list[str] = []
    for key in ("dialog_id", "saby_id"):
        val = _text(item.get(key))
        if val and val not in candidates:
            candidates.append(val)
    link_guid = _guid_from_link(_text(item.get("link")))
    if link_guid and link_guid not in candidates:
        candidates.insert(0, link_guid)
    for doc_id in candidates:
        msgs = await list_document_messages(doc_id)
        if msgs:
            return msgs
    return []


def merge_history(existing: dict[str, Any] | None, fresh_items: list[dict[str, Any]], *, inn: str) -> dict[str, Any]:
    by_id: dict[str, dict[str, Any]] = {}
    if isinstance(existing, dict):
        for item in existing.get("items") or []:
            if isinstance(item, dict) and item.get("saby_id"):
                by_id[str(item["saby_id"])] = item
    for item in fresh_items:
        sid = str(item.get("saby_id") or "")
        if not sid:
            continue
        prev = by_id.get(sid)
        if prev and item.get("messages") == [] and prev.get("messages"):
            item = {**item, "messages": prev["messages"]}
        by_id[sid] = item

    def sort_key(row: dict[str, Any]) -> tuple:
        return (str(row.get("date") or ""), str(row.get("number") or ""), str(row.get("saby_id") or ""))

    items = sorted(by_id.values(), key=sort_key, reverse=True)
    if len(items) > _MAX_STORED_HISTORY:
        items = items[:_MAX_STORED_HISTORY]
    counts: dict[str, int] = {}
    for item in items:
        kind = str(item.get("kind") or "other")
        counts[kind] = counts.get(kind, 0) + 1
    return {
        "inn": inn,
        "synced_at": datetime.now(timezone.utc).isoformat(),
        "items": items,
        "counts": counts,
        "total": len(items),
        "kind_labels": KIND_LABELS,
    }


async def fetch_client_history(inn: str, *, with_messages: bool = True) -> dict[str, Any]:
    inn = normalize_inn(inn)
    if len(inn) not in (10, 12):
        raise ValueError("ИНН должен содержать 10 или 12 цифр")
    if not is_configured():
        raise SabyNotConfigured(
            "Saby API не настроен: задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
            "или SBIS_LOGIN/SBIS_PASSWORD на сервере"
        )

    warnings: list[str] = []
    items: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _add(doc: dict[str, Any], kind: str, doc_type: str) -> None:
        sid = _text(doc.get("Идентификатор") or doc.get("ИдСБИС") or doc.get("ИдСбис"))
        if not sid or sid in seen:
            return
        party_inn = _doc_inn(doc)
        if party_inn and party_inn != inn:
            return
        seen.add(sid)
        items.append(normalize_document(doc, kind=kind, doc_type=doc_type or kind))

    for doc_type, kind in DOC_KINDS:
        try:
            docs = await list_documents_by_inn(inn, doc_type)
        except SabyApiError as exc:
            warnings.append(f"{doc_type}: {exc}")
            log.warning("list %s for %s failed: %s", doc_type, inn, exc)
            continue
        for doc in docs:
            _add(doc, kind, doc_type)
        await asyncio.sleep(0.12)

    try:
        for doc in await list_tasks_by_inn(inn):
            _add(doc, "task", _text(doc.get("Тип") or "СлужЗап"))
    except SabyApiError as exc:
        warnings.append(f"tasks: {exc}")
        log.warning("tasks for %s failed: %s", inn, exc)

    try:
        for kind, doc in await list_event_docs_by_inn(inn):
            _add(doc, kind, _text(doc.get("Тип") or kind))
    except SabyApiError as exc:
        warnings.append(f"events: {exc}")
        log.warning("events for %s failed: %s", inn, exc)

    if with_messages:
        await attach_messages(items, limit=_MAX_MESSAGE_DOCS, warnings=warnings)

    payload = merge_history(None, items, inn=inn)
    payload["warnings"] = warnings
    payload["auth_mode"] = auth_mode()
    return payload


async def fetch_deal_documents(inn: str) -> dict[str, Any]:
    """Счета и исходящие реализации для записи в сделку. Без нарядов, писем и задач."""
    inn = normalize_inn(inn)
    if len(inn) not in (10, 12):
        raise ValueError("ИНН должен содержать 10 или 12 цифр")
    if not is_configured():
        raise SabyNotConfigured("Saby API не настроен")
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for doc_type, kind in (("СчетИсх", "invoice"), ("ДокОтгрИсх", "realization")):
        docs = await list_documents_by_inn(inn, doc_type, max_pages=_DEAL_DOC_PAGES)
        for doc in docs:
            sid = _text(doc.get("Идентификатор") or doc.get("ИдСБИС") or doc.get("ИдСбис"))
            if not sid or sid in seen:
                continue
            party_inn = _doc_inn(doc)
            if party_inn and party_inn != inn:
                continue
            seen.add(sid)
            items.append(normalize_document(doc, kind=kind, doc_type=doc_type))
        docs.clear()
        await asyncio.sleep(0.12)
    return {"inn": inn, "items": items}


async def attach_messages(
    items: list[dict[str, Any]],
    *,
    limit: int | None = None,
    warnings: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Подтянуть обсуждения. Свежие наряды первыми — полный проход делаем по клику в карточке."""
    warn = warnings if warnings is not None else []
    ranked = sorted(
        [it for it in items if it.get("kind") in _MESSAGE_KINDS],
        key=lambda it: (str(it.get("date") or ""), str(it.get("number") or "")),
        reverse=True,
    )
    if limit is not None:
        ranked = ranked[: max(0, int(limit))]
    for it in ranked:
        try:
            it["messages"] = await list_item_messages(it)
        except Exception as exc:  # noqa: BLE001
            warn.append(f"messages {it.get('saby_id')}: {exc}")
        await asyncio.sleep(0.08)
    return items


async def load_item_messages(item: dict[str, Any]) -> list[dict[str, Any]]:
    return await list_item_messages(item)
