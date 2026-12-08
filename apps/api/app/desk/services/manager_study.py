"""Обучение агентов на диалогах живых менеджеров в мессенджерах CRM.

Собирает пары «клиент → менеджер», вытаскивает стиль и товары, которые предлагали люди,
сверяет названия с каталогом сайта и кладёт выжимку в базу знаний.
Это не fine-tune модели: обновляемый playbook + примеры для промпта.
"""

from __future__ import annotations

import logging
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.desk.models import Conversation, KnowledgeChunk, KnowledgeSource, Lead, Message, MessageRole, Organization
from app.desk.services.knowledge import ingest_text
from app.desk.services.llm import LLMProvider

logger = logging.getLogger(__name__)

STUDY_REF = "manager-dialogs-v1"
STUDY_TITLE = "Обучение: диалоги менеджеров"
STUDY_KIND = "manager_study"
# После ответа менеджера: dirty → короткий воркер; полный study не чаще этого интервала.
STUDY_DEBOUNCE_SEC = 12 * 60
STUDY_MIN_INTERVAL_SEC = 15 * 60
STUDY_PENDING_FORCE = 4
STUDY_DIRTY_POLL_SEC = 45 * 60
_PRODUCT_HINTS = (
    "эвотор", "атол", "sigma", "сбис", "saby", "офд", "фн", "ккт", "касса", "сканер",
    "тсд", "весы", "эквайр", "iiko", "1с", "битрикс", "amocrm", "маркиров", "егаис",
    "чеков", "фискал", "регистрац", "presto", "кэп", "эдо",
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _clip(text: str, n: int = 400) -> str:
    text = re.sub(r"\s+", " ", (text or "").strip())
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


def _pairs_from_crm_messages(messages: list[Any]) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    last_client = ""
    for raw in messages:
        if not isinstance(raw, dict):
            continue
        who = str(raw.get("from") or "")
        text = str(raw.get("text") or "").strip()
        if not text or who in {"system", "ai"}:
            continue
        if who == "client":
            last_client = text
        elif who == "manager" and len(text) >= 8:
            out.append((last_client, text))
    return out


async def collect_dialog_pairs(db: AsyncSession, org_id: str, *, limit: int = 120) -> list[dict[str, str]]:
    """Пары клиент/менеджер из CRM-лидов и канальных переписок."""
    pairs: list[dict[str, str]] = []
    seen: set[str] = set()

    leads = (
        await db.execute(select(Lead).where(Lead.org_id == org_id).order_by(Lead.updated_at.desc()).limit(200))
    ).scalars().all()
    for lead in leads:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        messages = fields.get("messages") if isinstance(fields.get("messages"), list) else []
        for client, manager in _pairs_from_crm_messages(messages):
            key = f"{client[:80]}|{manager[:120]}"
            if key in seen:
                continue
            seen.add(key)
            pairs.append({"client": _clip(client, 320), "manager": _clip(manager, 420)})
            if len(pairs) >= limit:
                return pairs

    convs = (
        await db.execute(
            select(Conversation).where(Conversation.org_id == org_id).order_by(Conversation.updated_at.desc()).limit(80)
        )
    ).scalars().all()
    for conv in convs:
        rows = (
            await db.execute(
                select(Message)
                .where(Message.conversation_id == conv.id)
                .order_by(Message.created_at.asc())
                .limit(80)
            )
        ).scalars().all()
        last_client = ""
        for row in rows:
            text = (row.content or "").strip()
            if not text:
                continue
            if row.role == MessageRole.user:
                last_client = text
            elif row.role == MessageRole.operator and len(text) >= 8:
                key = f"{last_client[:80]}|{text[:120]}"
                if key in seen:
                    continue
                seen.add(key)
                pairs.append({"client": _clip(last_client, 320), "manager": _clip(text, 420)})
                if len(pairs) >= limit:
                    return pairs
    return pairs


async def _catalog_names() -> list[str]:
    try:
        from app.desk.services.site_catalog import _load

        items = await _load()
        return [str(item.get("name") or "").strip() for item in items if item.get("name")]
    except Exception:
        logger.exception("catalog names for study failed")
        return []


def _product_hits(manager_texts: list[str], catalog_names: list[str]) -> list[tuple[str, int]]:
    blob = "\n".join(manager_texts).casefold()
    counts: Counter[str] = Counter()
    for name in catalog_names:
        needle = name.casefold().strip()
        if len(needle) < 4:
            continue
        words = [w for w in re.findall(r"[а-яёa-z0-9]{4,}", needle) if w not in {"worldcashbox", "для", "или"}]
        if not words:
            continue
        if all(w in blob for w in words[:2]) or needle in blob:
            counts[name] += blob.count(words[0])
    for hint in _PRODUCT_HINTS:
        n = len(re.findall(rf"(?<![а-яёa-z0-9]){re.escape(hint)}", blob))
        if n:
            counts[hint] += n
    return counts.most_common(24)


_PRICE_RE = re.compile(
    r"(?P<label>[А-ЯЁA-Za-zа-яё0-9][А-ЯЁA-Za-zа-яё0-9\s\-]{2,48}?)\s*[—\-:]?\s*"
    r"(?P<price>\d{1,3}(?:[\s\u00a0]\d{3})+|\d{3,7})\s*(?:₽|руб\.?|р\.?)",
    re.I,
)
_LOOSE_PRICE_RE = re.compile(
    r"(?P<price>\d{1,3}(?:[\s\u00a0]\d{3})+|\d{4,7})\s*(?:₽|руб\.?|р\.?)",
    re.I,
)


def _extract_prices(manager_texts: list[str]) -> list[dict[str, Any]]:
    """Цены, которые менеджеры реально называли клиентам."""
    found: list[dict[str, Any]] = []
    seen: set[tuple[str, int]] = set()
    for text in manager_texts:
        for match in _PRICE_RE.finditer(text):
            label = re.sub(r"\s+", " ", match.group("label")).strip(" :-—")
            digits = re.sub(r"\D", "", match.group("price"))
            if not digits or not label or len(label) < 3:
                continue
            price = int(digits)
            if price < 50 or price > 5_000_000:
                continue
            key = (label.casefold(), price)
            if key in seen:
                continue
            seen.add(key)
            found.append({"label": label[:80], "price": price, "snippet": _clip(match.group(0), 120)})
        if len(found) >= 40:
            break
    if len(found) < 8:
        for text in manager_texts:
            for match in _LOOSE_PRICE_RE.finditer(text):
                digits = re.sub(r"\D", "", match.group("price"))
                price = int(digits or "0")
                if price < 100 or price > 5_000_000:
                    continue
                start = max(0, match.start() - 40)
                ctx = text[start:match.end()].strip()
                key = (ctx.casefold()[:40], price)
                if key in seen:
                    continue
                seen.add(key)
                found.append({"label": _clip(ctx, 80), "price": price, "snippet": _clip(match.group(0), 80)})
                if len(found) >= 40:
                    return found
    return found


def _pairs_with_client(pairs: list[dict[str, str]]) -> list[dict[str, str]]:
    """Сначала пары, где видно, на что именно отвечал менеджер."""
    with_client = [p for p in pairs if (p.get("client") or "").strip()]
    without = [p for p in pairs if not (p.get("client") or "").strip()]
    return with_client + without


def _heuristic_playbook(
    pairs: list[dict[str, str]],
    products: list[tuple[str, int]],
    prices: list[dict[str, Any]],
) -> str:
    examples = [p for p in _pairs_with_client(pairs) if (p.get("client") or "").strip()][:12]
    if len(examples) < 6:
        examples = _pairs_with_client(pairs)[:12]
    lines = [
        "# Обучение по диалогам менеджеров WorldCashbox",
        "",
        "## Связь «вопрос клиента → ответ менеджера»",
        "- Всегда читай, что написал клиент: тема, боль, тон, уже названные факты.",
        "- Ответ менеджера смотри как реакцию на этот вопрос: зачем так ответили (уточнение, оффер, цена, следующий шаг).",
        "- На похожий вопрос клиента отвечай в том же логическом ходе, своими словами — не копируй чужую реплику.",
        "",
        "## Стиль",
        "- Пиши по-русски, коротко и по делу, как живой менеджер в мессенджере.",
        "- Не упоминай ИИ/бота. Обращайся на «Вы».",
        "- Сначала ответь на вопрос клиента, потом предложи следующий шаг.",
        "",
        "## Товары и услуги, которые чаще предлагали менеджеры",
    ]
    if products:
        for name, n in products:
            lines.append(f"- {name} (упоминаний ≈ {n})")
    else:
        lines.append("- Явных товарных упоминаний мало — смотри каталог сайта.")
    lines.extend(["", "## Цены из диалогов менеджеров"])
    if prices:
        for row in prices[:24]:
            money = f"{row['price']:,} ₽".replace(",", " ")
            lines.append(f"- {row['label']}: {money}")
    else:
        lines.append("- В выборке явных цен почти нет — сверяй с сайтом.")
    lines.extend(["", "## Примеры связок клиент → менеджер"])
    for row in examples:
        client = (row.get("client") or "").strip()
        if client:
            lines.append(f"Клиент спросил: {client}")
        else:
            lines.append("Клиент: (контекст не сохранён)")
        lines.append(f"Менеджер ответил так: {row['manager']}")
        lines.append("---")
    lines.extend(
        [
            "",
            "## Правило по фактам и адаптации",
            "- Диалоги менеджеров — ориентир стиля и типовых ходов под тип вопроса клиента, не готовые ответы.",
            "- Запрещено дословно копировать чужие реплики; лавируй под текущий вопрос и тон клиента.",
            "- Конкретные товары и услуги предлагай только из каталога сайта worldcashbox.ru / CRM-номенклатуры; названия копируй буквально.",
            "- Если в диалоге назвали модель, которой нет в каталоге — не предлагай её; подбери ближайшую позицию из каталога или уточни у клиента.",
            "- Цену для позиции из каталога бери с сайта/каталога; цены из диалогов — доп. формулировки.",
            "- Не выдумывай суммы и модели, которых нет в каталоге и в диалогах.",
            "- Новая или юридически сложная ситуация — рассуждай в рамках цели агента или handoff.",
        ]
    )
    return "\n".join(lines)


async def _llm_playbook(
    pairs: list[dict[str, str]],
    products: list[tuple[str, int]],
    prices: list[dict[str, Any]],
) -> str:
    llm = LLMProvider()
    if not llm.enabled or not pairs:
        return _heuristic_playbook(pairs, products, prices)
    ordered = _pairs_with_client(pairs)
    sample = "\n\n".join(
        (
            f"Клиент спросил: {p['client']}\nМенеджер ответил: {p['manager']}"
            if (p.get("client") or "").strip()
            else f"Менеджер: {p['manager']}"
        )
        for p in ordered[:40]
    )
    product_lines = "\n".join(f"- {name} ({n})" for name, n in products) or "- (мало прямых совпадений)"
    price_lines = "\n".join(
        f"- {row['label']}: {row['price']} ₽ ({row['snippet']})" for row in prices[:24]
    ) or "- (явных цен мало)"
    try:
        reply = await llm.chat(
            [
                {
                    "role": "system",
                    "content": (
                        "Ты методист отдела продаж WorldCashbox. По парам «что спросил клиент → как ответил менеджер» "
                        "составь playbook для ИИ-агента. Пиши по-русски. Главное — связь вопроса и хода ответа: "
                        "почему менеджер ответил именно так на такой вопрос. "
                        "Стиль и ситуации — ориентир, не скрипт для копирования; агент лавирует под текущего клиента. "
                        "Конкретные модели — из каталога сайта. Не выдумывай новых сумм."
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        "Собери markdown со разделами:\n"
                        "1) Как читать вопрос клиента (тема, боль, тон) перед ответом\n"
                        "2) Типовые связки «вопрос клиента → ход менеджера» "
                        "(уточнение / оффер / цена / следующий шаг) — кратко, без длинных цитат\n"
                        "3) Стиль и манера менеджеров (ориентир, не дословные шаблоны)\n"
                        "4) Какие направления/типы товаров чаще предлагают и при каких вопросах клиента "
                        "(ориентир для выбора из каталога, не прайс-лист моделей)\n"
                        "5) Цены и формулировки стоимости из диалогов\n"
                        "6) Чего избегать (игнорировать вопрос клиента, копировать реплики, "
                        "выдумывать модели вне каталога)\n"
                        "Товары:\n"
                        f"{product_lines}\n\nЦены из переписки:\n{price_lines}\n\nДиалоги:\n{sample}"
                    ),
                },
            ],
            max_tokens=1800,
            temperature=0.2,
        )
        text = str(reply.get("content") or "").strip()
        if len(text) < 80:
            return _heuristic_playbook(pairs, products, prices)
        return text
    except Exception:
        logger.exception("manager study llm failed")
        return _heuristic_playbook(pairs, products, prices)

async def _replace_study_source(db: AsyncSession, org_id: str, content: str) -> KnowledgeSource:
    old = (
        await db.execute(
            select(KnowledgeSource).where(
                KnowledgeSource.org_id == org_id,
                KnowledgeSource.source_ref == STUDY_REF,
            )
        )
    ).scalars().all()
    for source in old:
        await db.execute(delete(KnowledgeChunk).where(KnowledgeChunk.source_id == source.id))
        await db.delete(source)
    await db.flush()
    return await ingest_text(
        db,
        org_id=org_id,
        title=STUDY_TITLE,
        kind=STUDY_KIND,
        source_ref=STUDY_REF,
        content=content,
    )


def _parse_iso(raw: Any) -> datetime | None:
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


def _study_stored(org: Organization | None) -> dict[str, Any]:
    settings = org.settings if org and isinstance(org.settings, dict) else {}
    stored = settings.get("agents_manager_study")
    return dict(stored) if isinstance(stored, dict) else {}


def _studied_today(org: Organization) -> bool:
    when = _parse_iso(_study_stored(org).get("updatedAt"))
    if not when:
        return False
    return when.date() == _utcnow().date()


def _next_refresh_iso(from_when: datetime | None = None) -> str:
    base = from_when or _utcnow()
    return (base + timedelta(seconds=STUDY_DIRTY_POLL_SEC)).isoformat()


def study_status_payload(stored: dict[str, Any] | None) -> dict[str, Any]:
    """Публичный статус обучения для API/админки."""
    data = stored if isinstance(stored, dict) else {}
    dirty = bool(data.get("dirty"))
    updated = data.get("updatedAt")
    return {
        "studied": bool(updated),
        "dirty": dirty,
        "status": "dirty" if dirty else ("ok" if updated else "empty"),
        "pairs": int(data.get("pairs") or 0),
        "pendingPairs": int(data.get("pendingPairs") or 0),
        "products": data.get("products") or [],
        "prices": data.get("prices") or [],
        "brief": str(data.get("brief") or ""),
        "updatedAt": updated,
        "dirtyAt": data.get("dirtyAt"),
        "nextRefresh": data.get("nextRefresh") or (_next_refresh_iso() if dirty else None),
        "sourceId": data.get("sourceId"),
    }


async def mark_manager_study_dirty(db: AsyncSession, org: Organization | str) -> dict[str, Any]:
    """После ответа живого менеджера: dirty + счётчик; study сделает воркер."""
    if isinstance(org, str):
        row = await db.get(Organization, org)
        if row is None:
            return {"ok": False, "reason": "org_missing"}
        org = row
    settings = dict(org.settings or {})
    stored = dict(settings.get("agents_manager_study") or {}) if isinstance(settings.get("agents_manager_study"), dict) else {}
    now = _utcnow()
    pending = int(stored.get("pendingPairs") or 0) + 1
    stored.update(
        {
            "dirty": True,
            "dirtyAt": now.isoformat(),
            "pendingPairs": pending,
            "nextRefresh": _next_refresh_iso(now),
        }
    )
    settings["agents_manager_study"] = stored
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    return study_status_payload(stored)


def _should_refresh_dirty(stored: dict[str, Any]) -> bool:
    if not stored.get("dirty"):
        return False
    pending = int(stored.get("pendingPairs") or 0)
    if pending < 1:
        return False
    dirty_at = _parse_iso(stored.get("dirtyAt"))
    updated_at = _parse_iso(stored.get("updatedAt"))
    now = _utcnow()
    if updated_at and (now - updated_at).total_seconds() < STUDY_MIN_INTERVAL_SEC:
        return False
    if dirty_at:
        age = (now - dirty_at).total_seconds()
        # Много новых пар — ускоряем, но не чаще минуты от первой пометки.
        if pending >= STUDY_PENDING_FORCE * 2 and age >= 60:
            return True
        if age < STUDY_DEBOUNCE_SEC:
            return False
    return True


async def maybe_refresh_manager_study(db: AsyncSession, org: Organization) -> dict[str, Any] | None:
    """Инкрементальный refresh dirty-оргов (debounce + min interval)."""
    stored = _study_stored(org)
    if not _should_refresh_dirty(stored):
        return None
    return await study_manager_dialogs(db, org, force=True)


async def study_manager_dialogs(db: AsyncSession, org: Organization, *, force: bool = False) -> dict[str, Any]:
    if not force and _studied_today(org) and not _study_stored(org).get("dirty"):
        stored = _study_stored(org)
        return {
            "ok": True,
            "skipped": True,
            **study_status_payload(stored),
        }

    pairs = await collect_dialog_pairs(db, org.id)
    catalog_names = await _catalog_names()
    manager_texts = [p["manager"] for p in pairs]
    products = _product_hits(manager_texts, catalog_names)
    prices = _extract_prices(manager_texts)
    playbook = await _llm_playbook(pairs, products, prices)
    source = await _replace_study_source(db, org.id, playbook)

    brief_lines = [
        "Изучено по диалогам живых менеджеров.",
        f"Пар клиент→менеджер: {len(pairs)}.",
    ]
    if products:
        top = ", ".join(name for name, _ in products[:8])
        brief_lines.append(f"Чаще предлагали: {top}.")
    if prices:
        brief_lines.append(f"Цен из переписки: {len(prices)}.")
    brief_lines.append(
        "Учимся на связке «вопрос клиента → ответ менеджера»: стиль и ход — ориентир "
        "(не копировать дословно); конкретные товары и цены позиций — из каталога сайта/CRM."
    )
    brief = " ".join(brief_lines)

    now = _utcnow()
    settings = dict(org.settings or {})
    settings["agents_manager_study"] = {
        "updatedAt": now.isoformat(),
        "dirty": False,
        "dirtyAt": None,
        "pendingPairs": 0,
        "nextRefresh": _next_refresh_iso(now),
        "pairs": len(pairs),
        "products": [{"name": n, "count": c} for n, c in products[:16]],
        "prices": prices[:24],
        "brief": brief,
        "sourceId": source.id,
        "preview": _clip(playbook, 1200),
    }
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    payload = study_status_payload(settings["agents_manager_study"])
    return {
        "ok": True,
        "skipped": False,
        "products": payload["products"],
        "prices": payload["prices"],
        **payload,
    }


def study_brief_from_org(org: Organization | None) -> str:
    settings = org.settings if org and isinstance(org.settings, dict) else {}
    stored = settings.get("agents_manager_study")
    if not isinstance(stored, dict):
        return ""
    brief = str(stored.get("brief") or "").strip()
    preview = str(stored.get("preview") or "").strip()
    prices = stored.get("prices") if isinstance(stored.get("prices"), list) else []
    price_lines = []
    for row in prices[:12]:
        if not isinstance(row, dict):
            continue
        label = str(row.get("label") or "").strip()
        price = row.get("price")
        if label and isinstance(price, int):
            price_lines.append(f"- {label}: {price:,} ₽".replace(",", " "))
    parts = [brief]
    if price_lines:
        parts.append("Цены из диалогов менеджеров (ориентир формулировок):\n" + "\n".join(price_lines))
    if preview:
        parts.append("Фрагмент playbook (ориентир стиля, не скрипт):\n" + preview)
    return "\n\n".join(p for p in parts if p)


async def run_forever() -> None:
    """Суточное обучение + короткий цикл для dirty-оргов после ответов менеджеров."""
    import asyncio

    from app.desk.db import SessionLocal

    await asyncio.sleep(45)
    ticks = 0
    daily_ticks = max(1, (60 * 60 * 24) // STUDY_DIRTY_POLL_SEC)
    while True:
        try:
            async with SessionLocal() as db:
                orgs = (await db.execute(select(Organization))).scalars().all()
                for org in orgs:
                    try:
                        stored = _study_stored(org)
                        if stored.get("dirty"):
                            result = await maybe_refresh_manager_study(db, org)
                            if result is None and ticks > 0 and ticks % daily_ticks == 0:
                                await study_manager_dialogs(db, org, force=True)
                        elif ticks % daily_ticks == 0:
                            await study_manager_dialogs(db, org, force=False)
                    except Exception:
                        logger.exception("manager study failed org=%s", getattr(org, "id", "?"))
                        await db.rollback()
        except Exception:
            logger.exception("manager study loop failed")
        ticks += 1
        await asyncio.sleep(STUDY_DIRTY_POLL_SEC)
