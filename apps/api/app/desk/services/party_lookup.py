"""Компания, ИП и самозанятый по ИНН.

Сначала DaData, если задан ключ. Иначе открытый поиск ФНС.
Если ФНС не отвечает, берём ту же карточку из открытого реестра.
"""

from __future__ import annotations

import asyncio
import html
import json
import re
from datetime import date
from typing import Any

import httpx

from app.desk.config import get_settings

_INN10 = (2, 4, 10, 3, 5, 9, 4, 6, 8)
_INN12_1 = (7, 2, 4, 10, 3, 5, 9, 4, 6, 8)
_INN12_2 = (3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8)

_STATUS = {
    "ACTIVE": "Действует",
    "LIQUIDATING": "Ликвидируется",
    "LIQUIDATED": "Ликвидирована",
    "BANKRUPT": "Банкротство",
    "REORGANIZING": "В реорганизации",
}


def normalize_inn(raw: str) -> str:
    return "".join(ch for ch in str(raw or "") if ch.isdigit())


def inn_is_valid(inn: str) -> bool:
    if len(inn) == 10 and inn.isdigit():
        return inn[-1] == _check(inn, _INN10)
    if len(inn) == 12 and inn.isdigit():
        return inn[10] == _check(inn, _INN12_1) and inn[11] == _check(inn, _INN12_2)
    return False


def _check(inn: str, coeffs: tuple[int, ...]) -> str:
    total = sum(int(inn[i]) * coeffs[i] for i in range(len(coeffs)))
    return str(total % 11 % 10)


def _empty(inn: str, *, source: str = "", error: str = "") -> dict[str, Any]:
    return {
        "found": False,
        "inn": inn,
        "kind": "unknown",
        "kind_label": "Не найден" if not error else "Не удалось проверить",
        "name": "",
        "kpp": "",
        "ogrn": "",
        "address": "",
        "director": "",
        "status": "",
        "okved": "",
        "self_employed": None,
        "source": source,
        "error": error,
    }


def _apply_self_employed(card: dict[str, Any], flag: bool | None) -> dict[str, Any]:
    card["self_employed"] = flag
    if flag and card["kind"] == "unknown":
        card["found"] = True
        card["kind"] = "self_employed"
        card["kind_label"] = "Самозанятый"
        card["name"] = card["name"] or f"Самозанятый, ИНН {card['inn']}"
        card["source"] = card["source"] or "fns"
    elif flag and card["kind"] == "ip":
        card["kind_label"] = "ИП, самозанятый"
    return card


async def lookup_party(raw_inn: str) -> dict[str, Any]:
    inn = normalize_inn(raw_inn)
    if not inn_is_valid(inn):
        card = _empty(inn, error="Некорректный ИНН")
        card["kind_label"] = "Некорректный ИНН"
        return card

    settings = get_settings()
    card = _empty(inn)
    if settings.dadata_api_key:
        card = await _dadata(inn, settings.dadata_api_key)
    if not card["found"]:
        card = await _fns_egrul(inn)
    if not card["found"]:
        mirror = await _open_registry(inn)
        if mirror["found"]:
            card = mirror
        elif card.get("error"):
            card["kind_label"] = "Не удалось проверить"

    if len(inn) == 12:
        flag = await _fns_self_employed(inn)
        card = _apply_self_employed(card, flag)
    return card


async def suggest_party(raw_query: str, *, limit: int = 8) -> list[dict[str, Any]]:
    """Подсказки ИП/компаний по части ИНН или названию (DaData suggest)."""
    query = re.sub(r"\s+", " ", str(raw_query or "")).strip()
    digits = normalize_inn(query)
    needle = digits if len(digits) >= 3 and (not re.search(r"[A-Za-zА-Яа-яЁё]", query) or len(digits) >= len(query) - 2) else query
    if len(needle) < 3:
        return []
    settings = get_settings()
    if not settings.dadata_api_key:
        return []
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                "https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/party",
                headers={"Authorization": f"Token {settings.dadata_api_key}", "Accept": "application/json"},
                json={"query": needle, "count": max(1, min(limit, 20)), "branch_type": "MAIN"},
            )
            response.raise_for_status()
            payload = response.json()
    except Exception:
        return []

    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in payload.get("suggestions") or []:
        if not isinstance(row, dict):
            continue
        data = row.get("data") if isinstance(row.get("data"), dict) else {}
        inn = normalize_inn(str(data.get("inn") or ""))
        if not inn or inn in seen:
            continue
        seen.add(inn)
        name_obj = data.get("name") if isinstance(data.get("name"), dict) else {}
        name = str(
            name_obj.get("short_with_opf")
            or name_obj.get("full_with_opf")
            or row.get("value")
            or ""
        ).strip()
        kind = "ip" if data.get("type") == "INDIVIDUAL" else "company"
        out.append(
            {
                "inn": inn,
                "name": name,
                "kind": kind,
                "kind_label": "ИП" if kind == "ip" else "Компания",
                "address": str((data.get("address") or {}).get("value") or "")
                if isinstance(data.get("address"), dict)
                else "",
                "source": "dadata",
            }
        )
        if len(out) >= limit:
            break
    return out


async def _dadata(inn: str, token: str) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            response = await client.post(
                "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party",
                headers={"Authorization": f"Token {token}", "Accept": "application/json"},
                json={"query": inn, "branch_type": "MAIN"},
            )
            response.raise_for_status()
            payload = response.json()
    except Exception as exc:
        return _empty(inn, source="dadata", error=str(exc))

    row = next((item for item in (payload.get("suggestions") or []) if isinstance(item, dict)), None)
    data = (row or {}).get("data") if isinstance((row or {}).get("data"), dict) else None
    if not data:
        return _empty(inn, source="dadata")

    kind = "ip" if data.get("type") == "INDIVIDUAL" else "company"
    name = (data.get("name") or {}) if isinstance(data.get("name"), dict) else {}
    management = data.get("management") if isinstance(data.get("management"), dict) else {}
    state = data.get("state") if isinstance(data.get("state"), dict) else {}
    address = data.get("address") if isinstance(data.get("address"), dict) else {}
    title = str(name.get("short_with_opf") or name.get("full_with_opf") or (row or {}).get("value") or "")
    director = str(management.get("name") or "")
    post = str(management.get("post") or "")
    if post and director:
        director = f"{post}: {director}"
    return {
        "found": True,
        "inn": inn,
        "kind": kind,
        "kind_label": "ИП" if kind == "ip" else "Компания",
        "name": title,
        "kpp": str(data.get("kpp") or ""),
        "ogrn": str(data.get("ogrn") or ""),
        "address": str(address.get("value") or ""),
        "director": director,
        "status": _STATUS.get(str(state.get("status") or ""), str(state.get("status") or "")),
        "okved": str(data.get("okved") or ""),
        "self_employed": None,
        "source": "dadata",
        "error": "",
    }


def _clean(value: str) -> str:
    text = html.unescape(re.sub(r"<[^>]+>", " ", value or ""))
    return re.sub(r"\s+", " ", text).strip()


def _kind_from(name: str, ogrn: str) -> str:
    title = name.upper()
    if title.startswith("ИП ") or title.startswith("ИНДИВИДУАЛЬНЫЙ ПРЕДПРИНИМАТЕЛЬ") or len(ogrn) == 15:
        return "ip"
    return "company"


async def _open_registry(inn: str) -> dict[str, Any]:
    """Открытая карточка ЕГРЮЛ/ЕГРИП, когда egrul.nalog.ru недоступен."""
    headers = {"User-Agent": "Mozilla/5.0", "Accept": "application/json, text/html"}
    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=True) as client:
            tips = await client.get(
                "https://companium.ru/search/tips",
                params={"query": inn},
                headers=headers,
            )
            tips.raise_for_status()
            items = tips.json()
            match = next(
                (
                    item
                    for item in items
                    if isinstance(item, dict) and inn in _clean(str(item.get("content") or ""))
                ),
                None,
            )
            if not match:
                return _empty(inn, source="registry")
            content = html.unescape(str(match.get("content") or ""))
            href = re.search(r'href="(/id/[^"]+)"', content)
            spans = [part for part in (_clean(item) for item in re.findall(r"<span[^>]*>(.*?)</span>", content, flags=re.S)) if part]
            name = next((part for part in spans if not part.startswith("ИНН")), "")
            ogrn = str(match.get("ogrn") or "")
            rest = [part for part in spans if part != name and not part.startswith("ИНН")]
            city = next((part for part in rest if part.startswith(("г.", "г "))), "")
            director = next((part for part in rest if part != city and "ограничен" not in part.lower()), "")
            page = ""
            if href:
                opened = await client.get(f"https://companium.ru{href.group(1)}", headers=headers)
                if opened.status_code < 400:
                    page = opened.text
    except Exception as exc:
        return _empty(inn, source="registry", error=str(exc))

    if not name:
        return _empty(inn, source="registry")
    kpp = _copy_field(page, "kpp")
    ogrn = _copy_field(page, "ogrn") or ogrn
    address = _json_ld_address(page) or city
    okved = ""
    okved_match = re.search(r"ОКВЭД-2</p>\s*<table[\s\S]{0,400}?<td>([\d.]+)</td>", page or "")
    if okved_match:
        okved = okved_match.group(1)
    if not director:
        director = _director_line(page)
    kind = _kind_from(name, ogrn)
    return {
        "found": True,
        "inn": inn,
        "kind": kind,
        "kind_label": "ИП" if kind == "ip" else "Компания",
        "name": name,
        "kpp": kpp,
        "ogrn": ogrn,
        "address": address,
        "director": director,
        "status": "",
        "okved": okved,
        "self_employed": None,
        "source": "registry",
        "error": "",
    }


def _copy_field(page: str, field: str) -> str:
    match = re.search(rf'id="copy-{field}"[^>]*>([^<]+)', page or "")
    return _clean(match.group(1)) if match else ""


def _json_ld_address(page: str) -> str:
    match = re.search(
        r"<script type=['\"]application/ld\+json['\"]>\s*(.*?)\s*</script>",
        page or "",
        flags=re.S,
    )
    if not match:
        return ""
    try:
        payload = json.loads(match.group(1))
    except json.JSONDecodeError:
        return ""
    address = payload.get("address") if isinstance(payload, dict) else None
    if not isinstance(address, dict):
        return ""
    parts = [html.unescape(str(address.get("postalCode") or "")), html.unescape(str(address.get("streetAddress") or ""))]
    return ", ".join(part for part in parts if part)


def _director_line(page: str) -> str:
    match = re.search(r'class="fw-bold">Руководитель</div>\s*<div>(.*?)</div>', page or "", flags=re.S)
    text = _clean(match.group(1)) if match else ""
    if not text or "ограничен" in text.lower():
        return ""
    return text


async def _fns_egrul(inn: str) -> dict[str, Any]:
    headers = {
        "User-Agent": "Mozilla/5.0",
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": "https://egrul.nalog.ru/index.html",
    }
    try:
        async with httpx.AsyncClient(timeout=8, follow_redirects=True) as client:
            opened = await client.post(
                "https://egrul.nalog.ru/",
                data={"query": inn, "vyp3CaptchaToken": "", "page": "", "region": ""},
                headers=headers,
            )
            opened.raise_for_status()
            token = str((opened.json() or {}).get("t") or "")
            if not token:
                return _empty(inn, source="fns")
            rows: list[Any] = []
            for _ in range(5):
                await asyncio.sleep(0.6)
                found = await client.get(f"https://egrul.nalog.ru/search-result/{token}", headers=headers)
                found.raise_for_status()
                payload = found.json() or {}
                rows = payload.get("rows") or []
                if rows or payload.get("status") not in ("wait", None):
                    if rows:
                        break
            if not rows:
                return _empty(inn, source="fns")
    except Exception as exc:
        return _empty(inn, source="fns", error=str(exc))

    row = next((item for item in rows if isinstance(item, dict)), None)
    if not row:
        return _empty(inn, source="fns")
    name = str(row.get("n") or row.get("c") or "")
    marker = str(row.get("k") or row.get("t") or "").lower()
    kind = "ip" if marker == "ip" or name.upper().startswith("ИП") else "company"
    director = str(row.get("g") or "")
    return {
        "found": True,
        "inn": str(row.get("i") or inn),
        "kind": kind,
        "kind_label": "ИП" if kind == "ip" else "Компания",
        "name": name,
        "kpp": str(row.get("p") or ""),
        "ogrn": str(row.get("o") or ""),
        "address": str(row.get("a") or ""),
        "director": director,
        "status": "",
        "okved": "",
        "self_employed": None,
        "source": "fns",
        "error": "",
    }


async def _fns_self_employed(inn: str) -> bool | None:
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response = await client.post(
                "https://statusnpd.nalog.ru/api/v1/tracker/taxpayer_status",
                json={"inn": inn, "requestDate": date.today().isoformat()},
                headers={"Accept": "application/json"},
            )
            if response.status_code >= 400:
                return None
            payload = response.json()
    except Exception:
        return None
    if isinstance(payload, dict) and "status" in payload:
        return bool(payload.get("status"))
    return None
