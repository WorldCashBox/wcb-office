"""Обучение агентов на диалогах живых менеджеров в мессенджерах CRM.

Собирает пары «клиент → менеджер», вытаскивает стиль и товары, которые предлагали люди,
сверяет названия с каталогом сайта и кладёт выжимку в базу знаний.
Это не fine-tune модели: обновляемый playbook + примеры для промпта.
"""

from __future__ import annotations

import logging
import re
from collections import Counter
from datetime import datetime, timezone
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


def _heuristic_playbook(
    pairs: list[dict[str, str]],
    products: list[tuple[str, int]],
    prices: list[dict[str, Any]],
) -> str:
    examples = pairs[:10]
    lines = [
        "# Обучение по диалогам менеджеров WorldCashbox",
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
    lines.extend(["", "## Примеры живых ответов"])
    for row in examples:
        if row["client"]:
            lines.append(f"Клиент: {row['client']}")
        lines.append(f"Менеджер: {row['manager']}")
        lines.append("---")
    lines.extend(
        [
            "",
            "## Правило по фактам",
            "- Стиль и типичные направления — из этого обучения.",
            "- Конкретные товары и услуги предлагай только из каталога сайта worldcashbox.ru / CRM-номенклатуры; названия копируй буквально.",
            "- Если в диалоге назвали модель, которой нет в каталоге — не предлагай её; подбери ближайшую позицию из каталога или уточни у клиента.",
            "- Цену для позиции из каталога бери с сайта/каталога; цены из диалогов — доп. формулировки.",
            "- Не выдумывай суммы и модели, которых нет в каталоге и в диалогах.",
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
    sample = "\n\n".join(
        (f"Клиент: {p['client']}\nМенеджер: {p['manager']}" if p["client"] else f"Менеджер: {p['manager']}")
        for p in pairs[:40]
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
                        "Ты методист отдела продаж WorldCashbox. По диалогам живых менеджеров с клиентами "
                        "составь playbook для ИИ-агента. Пиши по-русски. Стиль и ситуации — из диалогов; "
                        "конкретные модели агент возьмёт из каталога сайта, поэтому не закрепляй выдуманную номенклатуру. "
                        "Не выдумывай новых сумм."
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        "Собери markdown со разделами:\n"
                        "1) Стиль и манера менеджеров\n"
                        "2) Какие направления/типы товаров чаще предлагают и в каких ситуациях "
                        "(ориентир для выбора из каталога, не прайс-лист моделей)\n"
                        "3) Цены и формулировки стоимости из диалогов\n"
                        "4) Типичные формулировки (короткие цитаты)\n"
                        "5) Чего избегать (в т.ч. выдумывать модели вне каталога)\n"
                        "Товары:\n"
                        f"{product_lines}\n\nЦены из переписки:\n{price_lines}\n\nДиалоги:\n{sample}"
                    ),
                },
            ],
            max_tokens=1600,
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


def _studied_today(org: Organization) -> bool:
    settings = org.settings if isinstance(org.settings, dict) else {}
    stored = settings.get("agents_manager_study")
    if not isinstance(stored, dict):
        return False
    raw = str(stored.get("updatedAt") or "")
    if not raw:
        return False
    try:
        when = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return False
    now = _utcnow()
    return when.astimezone(timezone.utc).date() == now.date()


async def study_manager_dialogs(db: AsyncSession, org: Organization, *, force: bool = False) -> dict[str, Any]:
    if not force and _studied_today(org):
        stored = (org.settings or {}).get("agents_manager_study") if isinstance(org.settings, dict) else {}
        stored = stored if isinstance(stored, dict) else {}
        return {
            "ok": True,
            "skipped": True,
            "pairs": int(stored.get("pairs") or 0),
            "products": stored.get("products") or [],
            "sourceId": stored.get("sourceId"),
            "brief": str(stored.get("brief") or ""),
            "updatedAt": stored.get("updatedAt"),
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
    brief_lines.append("Стиль — из диалогов; конкретные товары и цены позиций — из каталога сайта/CRM.")
    brief = " ".join(brief_lines)

    settings = dict(org.settings or {})
    settings["agents_manager_study"] = {
        "updatedAt": _utcnow().isoformat(),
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
    return {
        "ok": True,
        "skipped": False,
        "pairs": len(pairs),
        "products": [{"name": n, "count": c} for n, c in products[:16]],
        "prices": prices[:24],
        "sourceId": source.id,
        "brief": brief,
        "updatedAt": settings["agents_manager_study"]["updatedAt"],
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
        parts.append("Цены из диалогов менеджеров:\n" + "\n".join(price_lines))
    if preview:
        parts.append("Фрагмент playbook:\n" + preview)
    return "\n\n".join(p for p in parts if p)


async def run_forever() -> None:
    """Раз в сутки обновляет обучение по диалогам менеджеров для всех организаций."""
    import asyncio

    from app.desk.db import SessionLocal

    await asyncio.sleep(45)
    while True:
        try:
            async with SessionLocal() as db:
                orgs = (await db.execute(select(Organization))).scalars().all()
                for org in orgs:
                    try:
                        await study_manager_dialogs(db, org, force=False)
                    except Exception:
                        logger.exception("manager study failed org=%s", getattr(org, "id", "?"))
                        await db.rollback()
        except Exception:
            logger.exception("manager study loop failed")
        await asyncio.sleep(60 * 60 * 24)
