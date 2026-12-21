"""Синхронизация каталога CRM со складом Saby Retail (номенклатура + остатки)."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from typing import Any

import httpx

from app.desk.config import get_settings
from app.desk.services.saby_api import SabyApiError, SabyNotConfigured, http_auth_headers, is_configured

log = logging.getLogger("office.desk.saby_catalog")

RETAIL_BASE = "https://api.sbis.ru/retail"
# У Saby на большой странице с остатками часто HTTP 500. 50 стабильнее лимита 1000.
_PAGE_SIZE = 50
_MAX_FOLDER_DEPTH = 12
_SKIP_GROUP_RE = re.compile(r"^(архив|тест)", re.IGNORECASE)
_AUTO_POINT_HINTS = ("worldcashbox",)
# СБИС блокирует метод на 120 с, если вызывать его пачкой.
_RETAIL_GAP_SEC = 1.5
_retail_gap_lock = asyncio.Lock()
_last_retail_at = 0.0
_sync_lock = asyncio.Lock()
_point_cache: tuple[int, str] | None = None


def retail_error_text(status: int, body: str) -> str:
    low = (body or "").lower()
    if "слишком часто" in low or "будет заблокирован" in low:
        return (
            "СБИС ограничил частоту запросов к каталогу на 2 минуты. "
            "Подождите и нажмите синхронизацию один раз."
        )
    snippet = " ".join((body or "")[:180].split())
    return f"Retail API HTTP {status}" + (f": {snippet}" if snippet else "")


async def _pace_retail() -> None:
    global _last_retail_at
    async with _retail_gap_lock:
        wait = _RETAIL_GAP_SEC - (time.monotonic() - _last_retail_at)
        if wait > 0:
            await asyncio.sleep(wait)
        _last_retail_at = time.monotonic()


class SabyPointPickError(SabyApiError):
    def __init__(self, message: str, *, points: list[dict[str, Any]]):
        super().__init__(message)
        self.points = points


def _parse_num(value: Any) -> float:
    if value is None:
        return 0.0
    text = str(value).strip().replace("\xa0", " ").replace(" ", "").replace(",", ".")
    if not text:
        return 0.0
    try:
        return float(text)
    except ValueError:
        return 0.0


def _is_folder(row: dict[str, Any]) -> bool:
    """Раздел каталога. Товар с нулевым остатком и без цены остаётся товаром."""
    if row.get("isParent") is True or row.get("isFolder") is True:
        return True
    if row.get("article") or row.get("nomNumber") or row.get("cost") is not None:
        return False
    if row.get("balance") not in (None, ""):
        return False
    if row.get("id") not in (None, ""):
        return False
    return row.get("hierarchicalId") is not None and bool(row.get("name"))


def _folder_id(row: dict[str, Any]) -> int | None:
    raw = row.get("hierarchicalId") if _is_folder(row) else None
    if raw is None:
        raw = row.get("id") if _is_folder(row) else None
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def _map_product(row: dict[str, Any], group: str, *, skip_archive: bool) -> dict[str, Any] | None:
    name = str(row.get("name") or "").strip()
    if not name:
        return None
    article = str(row.get("article") or row.get("nomNumber") or "").strip()
    unit = str(row.get("unit") or "шт").strip() or "шт"
    group = group.strip()
    if skip_archive and (_SKIP_GROUP_RE.match(group) or _SKIP_GROUP_RE.match(name)):
        return None
    barcodes = row.get("barcodes") or []
    barcode = ""
    if isinstance(barcodes, list) and barcodes:
        first = barcodes[0]
        if isinstance(first, dict):
            barcode = str(first.get("code") or "").strip()
        else:
            barcode = str(first).strip()
    cost = row.get("cost")
    price = _parse_num(cost)
    kind = str(row.get("nomenclatureType") or row.get("nomType") or row.get("type") or "").strip()
    sbis_id = row.get("id")
    try:
        sbis_id_int = int(sbis_id) if sbis_id is not None else None
    except (TypeError, ValueError):
        sbis_id_int = None
    return {
        "name": name,
        "sku": article,
        "price": price,
        "unit": unit,
        "stock": _parse_num(row.get("balance")),
        "group": group,
        "type": kind,
        "barcode": barcode,
        "sbisId": sbis_id_int,
    }


def _parse_nomenclature_page(payload: Any) -> tuple[list[dict[str, Any]], bool]:
    if isinstance(payload, list):
        return [r for r in payload if isinstance(r, dict)], False
    if not isinstance(payload, dict):
        return [], False
    items = (
        payload.get("nomenclatures")
        or payload.get("items")
        or payload.get("salesPoints")
        or payload.get("points")
        or payload.get("pointList")
        or []
    )
    if not isinstance(items, list):
        items = []
    rows = [r for r in items if isinstance(r, dict)]
    outcome = payload.get("outcome")
    if isinstance(outcome, dict):
        outcome = outcome.get("hasMore")
    return rows, bool(outcome)


def _norm_key(item: dict[str, Any]) -> str:
    sku = str(item.get("sku") or "").strip().lower()
    name = str(item.get("name") or "").strip().lower()
    if sku:
        return f"sku:{sku}"
    return f"name:{name}"


def _sbis_id(row: dict[str, Any]) -> int | None:
    try:
        raw = row.get("sbisId")
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def merge_catalog(
    existing: list[dict[str, Any]],
    incoming: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Склад Saby — источник истины; позиции только из файла без совпадения остаются в каталоге."""
    existing_sbis = {_sbis_id(r): r for r in existing if isinstance(r, dict) and _sbis_id(r) is not None}
    existing_keys = {_norm_key(r) for r in existing if isinstance(r, dict)}
    incoming_keys = {_norm_key(r) for r in incoming}
    incoming_sbis_ids = {sid for sid in (_sbis_id(r) for r in incoming) if sid is not None}

    matched = 0
    updated = 0
    new = 0
    merged_incoming: list[dict[str, Any]] = []
    for inc in incoming:
        sid = _sbis_id(inc)
        prior = existing_sbis.get(sid) if sid is not None else None
        if prior is None:
            key = _norm_key(inc)
            for row in existing:
                if isinstance(row, dict) and _norm_key(row) == key:
                    prior = row
                    break
        if prior is not None:
            matched += 1
            row = {**prior, **inc}
            if (
                prior.get("stock") != inc.get("stock")
                or prior.get("price") != inc.get("price")
                or prior.get("name") != inc.get("name")
            ):
                updated += 1
        else:
            new += 1
            row = dict(inc)
        merged_incoming.append(row)

    manual_only: list[dict[str, Any]] = []
    for row in existing:
        if not isinstance(row, dict):
            continue
        sid = _sbis_id(row)
        if sid is not None and sid in incoming_sbis_ids:
            continue
        if _norm_key(row) in incoming_keys:
            continue
        manual_only.append(dict(row))

    out = merged_incoming + manual_only
    summary = {
        "incoming": len(incoming),
        "matched": matched,
        "updated": updated,
        "new": new,
        "manualKept": len(manual_only),
        "total": len(out),
    }
    return out, summary


async def _retail_get(
    client: httpx.AsyncClient,
    path: str,
    params: dict[str, Any] | None = None,
    *,
    retry_auth: bool = True,
) -> Any:
    await _pace_retail()
    url = f"{RETAIL_BASE}/{path.lstrip('/')}"
    auth = await http_auth_headers(client)
    # Retail ждёт X-SBISAccessToken. Лишний Authorization: Bearer у их шлюза даёт 500.
    headers = {"Accept": "application/json", "User-Agent": "WCB-Office-CRM/1.0"}
    if auth.get("X-SBISAccessToken"):
        headers["X-SBISAccessToken"] = auth["X-SBISAccessToken"]
    elif auth.get("X-SBISSessionID"):
        headers["X-SBISSessionID"] = auth["X-SBISSessionID"]
    response = await client.get(url, params=params or {}, headers=headers)
    if response.status_code == 401 and retry_auth:
        auth = await http_auth_headers(client, force=True)
        headers.pop("X-SBISAccessToken", None)
        headers.pop("X-SBISSessionID", None)
        if auth.get("X-SBISAccessToken"):
            headers["X-SBISAccessToken"] = auth["X-SBISAccessToken"]
        elif auth.get("X-SBISSessionID"):
            headers["X-SBISSessionID"] = auth["X-SBISSessionID"]
        response = await client.get(url, params=params or {}, headers=headers)
    if response.status_code >= 400:
        raise SabyApiError(
            retail_error_text(response.status_code, response.text or ""),
            details=(response.text or "")[:800],
        )
    try:
        return response.json()
    except ValueError as exc:
        raise SabyApiError("Retail API вернул не JSON", details=response.text[:300]) from exc


def _point_label(row: dict[str, Any]) -> str:
    return str(row.get("name") or row.get("title") or row.get("address") or "").strip()


def _point_id(row: dict[str, Any]) -> int | None:
    raw = row.get("pointId") or row.get("id")
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def normalize_retail_points(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for row in rows:
        pid = _point_id(row)
        if pid is None:
            continue
        label = _point_label(row) or f"точка {pid}"
        out.append({"pointId": pid, "name": label})
    return out


def pick_retail_point(
    rows: list[dict[str, Any]],
    *,
    point_id: str,
    point_name: str,
    point_id_override: int | None = None,
) -> tuple[int, str]:
    """Какая точка продаж (и её склад) — в вашем кабинете Saby."""
    if point_id_override is not None:
        want = int(point_id_override)
        for row in rows:
            pid = _point_id(row)
            if pid == want:
                return want, _point_label(row) or f"точка {want}"
        return want, f"точка {want}"

    if point_id:
        try:
            want = int(str(point_id).strip())
        except ValueError as exc:
            raise SabyApiError("SBIS_RETAIL_POINT_ID должен быть числом") from exc
        for row in rows:
            pid = _point_id(row)
            if pid == want:
                label = _point_label(row) or f"точка {want}"
                return want, label
        return want, f"точка {want}"

    want_name = (point_name or "").strip().casefold()
    if want_name:
        matches: list[tuple[int, str]] = []
        for row in rows:
            pid = _point_id(row)
            label = _point_label(row)
            if pid is None:
                continue
            if want_name in label.casefold():
                matches.append((pid, label or f"точка {pid}"))
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            names = ", ".join(m[1] for m in matches[:5])
            raise SabyApiError(
                f"Несколько точек Saby подходят под SBIS_RETAIL_POINT_NAME. Уточните имя или задайте ID: {names}"
            )
        raise SabyApiError(
            f"Точка продаж с названием «{point_name}» не найдена в вашем Saby. "
            "Проверьте SBIS_RETAIL_POINT_NAME или задайте SBIS_RETAIL_POINT_ID."
        )

    parsed: list[tuple[int, str]] = []
    for row in rows:
        pid = _point_id(row)
        if pid is None:
            continue
        parsed.append((pid, _point_label(row) or f"точка {pid}"))
    if len(parsed) == 1:
        return parsed[0]
    if len(parsed) > 1:
        for hint in _AUTO_POINT_HINTS:
            hits = [p for p in parsed if hint in p[1].casefold()]
            if len(hits) == 1:
                return hits[0]
        points = normalize_retail_points(rows)
        names = ", ".join(p[1] for p in parsed[:8])
        raise SabyPointPickError(
            "Выберите точку продаж (склад) для каталога или задайте SBIS_RETAIL_POINT_ID на сервере.",
            points=points,
        ) from None
    raise SabyApiError(
        "Saby не вернул точки продаж (Retail). Нужна точка со складом; "
        "задайте SBIS_RETAIL_POINT_ID вручную."
    )


async def fetch_retail_points() -> list[dict[str, Any]]:
    if not is_configured():
        raise SabyNotConfigured(
            "Saby API не настроен: задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
            "или SBIS_LOGIN/SBIS_PASSWORD на сервере"
        )
    async with httpx.AsyncClient(timeout=60.0) as client:
        payload = await _retail_get(client, "point/list")
    rows, _ = _parse_nomenclature_page(payload)
    return normalize_retail_points(rows)


async def resolve_retail_point(
    client: httpx.AsyncClient,
    *,
    point_id_override: int | None = None,
) -> tuple[int, str]:
    global _point_cache
    if point_id_override is not None:
        cached_name = _point_cache[1] if _point_cache and _point_cache[0] == point_id_override else ""
        return point_id_override, cached_name or f"точка {point_id_override}"
    if _point_cache is not None:
        return _point_cache
    s = get_settings()
    if (s.sbis_retail_point_id or "").strip() and not (s.sbis_retail_point_name or "").strip():
        try:
            pid = int(str(s.sbis_retail_point_id).strip())
        except ValueError as exc:
            raise SabyApiError("SBIS_RETAIL_POINT_ID должен быть числом") from exc
        return pid, f"точка {pid}"
    payload = await _retail_get(client, "point/list")
    rows, _ = _parse_nomenclature_page(payload)
    if not rows:
        raise SabyApiError(
            "Saby не вернул точки продаж. Задайте SBIS_RETAIL_POINT_ID вручную "
            "(точка продаж → склад с остатками в вашем кабинете)."
        )
    picked = pick_retail_point(
        rows,
        point_id=s.sbis_retail_point_id,
        point_name=s.sbis_retail_point_name,
        point_id_override=None,
    )
    _point_cache = picked
    return picked


async def _fetch_folder(
    client: httpx.AsyncClient,
    point_id: int,
    folder_id: int | None,
    group_prefix: str,
    *,
    skip_archive: bool,
    depth: int = 0,
    seen: set[int] | None = None,
    raw_products: bool = False,
) -> list[dict[str, Any]]:
    if raw_products and depth > 32:
        raise SabyApiError("Слишком глубокий каталог СБИС")
    if depth > _MAX_FOLDER_DEPTH and not raw_products:
        return []
    seen = seen if seen is not None else set()
    products: list[dict[str, Any]] = []
    folder_queue: list[tuple[int, str]] = []
    seen_pages = set()
    page_no = 0
    while page_no < 200:
        params: dict[str, Any] = {
            "pointId": point_id,
            "withBalance": "true",
            "pageSize": _PAGE_SIZE,
            "page": page_no,
        }
        if folder_id is not None:
            params["folder"] = folder_id
        page = await _retail_get(client, "v2/nomenclature/list", params)
        rows, has_more = _parse_nomenclature_page(page)
        if raw_products:
            data = page
            if isinstance(page, dict):
                data = page.get("nomenclatures", page.get("items"))
            if not isinstance(data, list) or len(data) != len(rows) or (not rows and has_more):
                raise SabyApiError("Некорректная страница каталога СБИС")
            signature = tuple((str(r.get("id")), str(r.get("hierarchicalId"))) for r in rows)
            if signature in seen_pages:
                raise SabyApiError("СБИС повторил страницу каталога")
            seen_pages.add(signature)
        if not rows:
            break
        for row in rows:
            if raw_products and (row.get("isArchived") or row.get("archived") or row.get("isDeleted")):
                continue
            if _is_folder(row):
                fid = _folder_id(row)
                fname = str(row.get("name") or "").strip()
                child_group = f"{group_prefix} / {fname}".strip(" /") if group_prefix and fname else fname or group_prefix
                if skip_archive and fname and _SKIP_GROUP_RE.match(fname):
                    continue
                if raw_products and fid is None:
                    raise SabyApiError("Нет ID раздела СБИС")
                if fid is not None and fid not in seen:
                    seen.add(fid)
                    folder_queue.append((fid, child_group))
                continue
            if raw_products:
                if not _SKIP_GROUP_RE.match(str(row.get("name") or "").strip()):
                    products.append(row)
                continue
            mapped = _map_product(row, group_prefix, skip_archive=skip_archive)
            if mapped:
                products.append(mapped)
        if len(rows) < _PAGE_SIZE and not has_more:
            break
        if isinstance(page, dict) and "outcome" in page and not has_more:
            break
        page_no += 1
    else:
        if raw_products:
            raise SabyApiError("Превышен лимит страниц СБИС")

    for fid, gprefix in folder_queue:
        products.extend(
            await _fetch_folder(
                client, point_id, fid, gprefix, skip_archive=skip_archive, depth=depth + 1, seen=seen,
                raw_products=raw_products,
            )
        )
    return products


async def fetch_product_rows(point_id: int) -> list[dict[str, Any]]:
    """Keep absent values distinct from explicit zeroes for Office products."""
    if point_id <= 0 or not is_configured():
        raise SabyNotConfigured("Проверьте настройки Saby Retail")
    async with _sync_lock, httpx.AsyncClient(timeout=120.0) as client:
        points, _ = _parse_nomenclature_page(await _retail_get(client, "point/list"))
        if sum(_point_id(p) == point_id for p in points) != 1:
            raise SabyApiError("Не удалось подтвердить точку СБИС")
        return await _fetch_folder(client, point_id, None, "", skip_archive=True, raw_products=True)


async def fetch_catalog_from_sbis(
    *,
    point_id_override: int | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if not is_configured():
        raise SabyNotConfigured(
            "Saby API не настроен: задайте SBIS_APP_CLIENT_ID/SECRET/SECRET_KEY "
            "или SBIS_LOGIN/SBIS_PASSWORD на сервере"
        )
    if _sync_lock.locked():
        raise SabyApiError("Синхронизация каталога уже выполняется. Дождитесь окончания и не нажимайте кнопку повторно.")
    s = get_settings()
    skip_archive = s.sbis_catalog_skip_archive
    async with _sync_lock, httpx.AsyncClient(timeout=120.0) as client:
        point_id, point_name = await resolve_retail_point(client, point_id_override=point_id_override)
        items = await _fetch_folder(client, point_id, None, "", skip_archive=skip_archive)
    point_meta = {"pointId": point_id, "pointName": point_name, "balanceSource": "retail_warehouse"}
    # dedupe by sbisId
    seen: set[int] = set()
    unique: list[dict[str, Any]] = []
    for row in items:
        sid = row.get("sbisId")
        if sid is None:
            unique.append(row)
            continue
        try:
            sid_int = int(sid)
        except (TypeError, ValueError):
            unique.append(row)
            continue
        if sid_int in seen:
            continue
        seen.add(sid_int)
        unique.append(row)
    log.info(
        "saby catalog fetched account=retail point=%s (%s) items=%s",
        point_id,
        point_name,
        len(unique),
    )
    return unique, point_meta
