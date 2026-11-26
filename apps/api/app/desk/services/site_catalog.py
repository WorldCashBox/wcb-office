"""Цены с worldcashbox.ru для ответов в сделке. Кэш на процессе, без выдуманных сумм."""

from __future__ import annotations

import html
import re
import time
from typing import Any

import httpx

_PAGES = (
    "https://worldcashbox.ru/",
    "https://worldcashbox.ru/catalog/onlainkassy",
    "https://worldcashbox.ru/catalog/acquiring",
    "https://worldcashbox.ru/catalog/fiscalnyeregistratory",
    "https://worldcashbox.ru/catalog/skaneryshtrikhkoda",
    "https://worldcashbox.ru/catalog/raskhodnyematerialy",
)
_CARD = re.compile(
    r'<h3 class="text-lg font-bold[^"]*">(?P<name>.*?)</h3>'
    r'.*?text-2xl font-extrabold[^"]*">(?P<price>[\d\s\u00a0]+)',
    re.S,
)
_TOKEN = re.compile(r"[а-яёa-z0-9]{4,}", re.I)
_KASSA = ("эвотор", "sigma", "смарт-терминал", "онлайн-касс", "атол стб")
_DEVICE = ("смарт-терминал", "эвотор 5", "эвотор 7")
_NOT_DEVICE = ("настройк", "обмен", "лиценз", "интеграц", "модерниз", "пакет", "connect", "регистрац")
_STAPLE = ("офд", "фискальн", "чековая лента", "сканер")

_cache: list[dict[str, Any]] = []
_cached_at = 0.0
_TTL = 60 * 30


def _clean(name: str) -> str:
    text = re.sub(r"<[^>]+>", "", name)
    return html.unescape(re.sub(r"\s+", " ", text)).strip()


def _parse(page: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()
    for match in _CARD.finditer(page):
        name = _clean(match.group("name"))
        digits = re.sub(r"\D", "", match.group("price"))
        if not name or not digits:
            continue
        price = int(digits)
        key = (name.casefold(), price)
        if key in seen or price <= 0:
            continue
        seen.add(key)
        tail = page[match.end(): match.end() + 500]
        stock_match = re.search(r'rounded-full text-xs font-semibold[^>]*>([^<]+)', tail)
        stock = _clean(stock_match.group(1)) if stock_match else ""
        rows.append({"name": name, "price": price, "stock": stock})
    return rows


async def _load() -> list[dict[str, Any]]:
    global _cache, _cached_at
    now = time.monotonic()
    if _cache and now - _cached_at < _TTL:
        return _cache
    headers = {"User-Agent": "WorldCashboxDesk/1.0"}
    found: list[dict[str, Any]] = []
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True, headers=headers) as client:
            for url in _PAGES:
                try:
                    res = await client.get(url)
                except httpx.HTTPError:
                    continue
                if res.status_code == 200:
                    found.extend(_parse(res.text))
    except httpx.HTTPError:
        return _cache
    if found:
        _cache = found
        _cached_at = now
    return _cache


def _score(name: str, query: str, tokens: set[str]) -> int:
    low = name.casefold()
    score = sum(3 for token in tokens if token in low)
    if any(mark in low for mark in _KASSA):
        score += 2
    if "маркир" in query and "сканер" in low:
        score += 3
    if any(mark in low for mark in _STAPLE):
        score += 1
    return score


def _devices(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in sorted(rows, key=lambda item: item["price"]):
        low = row["name"].casefold()
        if any(mark in low for mark in _NOT_DEVICE):
            continue
        if not any(mark in low for mark in _DEVICE):
            continue
        if low in seen:
            continue
        seen.add(low)
        found.append(row)
        if len(found) >= 6:
            break
    return found


def _fn_terms(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in sorted(rows, key=lambda item: item["price"]):
        low = row["name"].casefold()
        if "фн в подарок" not in low or ("15" not in low and "36" not in low):
            continue
        if low in seen:
            continue
        seen.add(low)
        found.append(row)
    return found


def offer_reply(rows: list[dict[str, Any]], *, egais: bool = False) -> str:
    devices = _devices(rows)
    terms = _fn_terms(rows)
    lines = ["Из каталога worldcashbox.ru могу предложить такие кассы:"]
    lines.extend(f"— {row['name']} — {row['price']:,} ₽".replace(",", " ") for row in devices)
    if terms:
        lines.append("Фискальный накопитель в каталоге идёт вместе с регистрацией в ФНС:")
        lines.extend(f"— {row['name']} — {row['price']:,} ₽".replace(",", " ") for row in terms)
    if egais:
        lines.append("Для точки с ЕГАИС обычно ставят ФН на 15 месяцев.")
    return "\n".join(lines)


async def concrete_offer(prompt: str) -> str:
    focus = (prompt or "").casefold()
    if "переписка:" in focus:
        focus = focus.split("переписка:", 1)[1]
    if not any(word in focus for word in ("касс", "ккт", "фн", "фискаль")):
        return ""
    rows = await _load()
    if not _devices(rows):
        return ""
    return offer_reply(rows, egais="егаис" in focus)


async def catalog_for(prompt: str, limit: int = 16) -> str:
    rows = await _load()
    if not rows:
        return ""
    query = (prompt or "").casefold()
    focus = query.split("переписка:", 1)[1] if "переписка:" in query else query
    tokens = {token.casefold() for token in _TOKEN.findall(focus)}
    ranked = sorted(rows, key=lambda row: (-_score(row["name"], focus, tokens), row["price"]))
    picked: list[dict[str, Any]] = []
    seen: set[str] = set()
    if any(word in focus for word in ("касс", "ккт", "эвотор", "фн", "фискаль")):
        for row in _devices(ranked) + _fn_terms(ranked):
            key = row["name"].casefold()
            if key in seen:
                continue
            picked.append(row)
            seen.add(key)
    for row in ranked:
        if _score(row["name"], focus, tokens) <= 0:
            continue
        key = row["name"].casefold()
        if key in seen:
            continue
        seen.add(key)
        picked.append(row)
        if len(picked) >= limit:
            break
    if len(picked) < 6:
        for row in ranked:
            key = row["name"].casefold()
            if key in seen or not any(mark in key for mark in _KASSA):
                continue
            seen.add(key)
            picked.append(row)
            if len(picked) >= 8:
                break
    lines = []
    for row in picked[:limit]:
        price = f"{row['price']:,} ₽".replace(",", " ")
        stock = row.get("stock") or "наличие на сайте не указано"
        lines.append(f"- {row['name']} — {price}, {stock}")
    return "\n".join(lines)
