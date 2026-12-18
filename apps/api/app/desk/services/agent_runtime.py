from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified
from app.desk.models import (
    Agent,
    AgentRunLog,
    Conversation,
    Followup,
    FollowupStatus,
    Handoff,
    HandoffStatus,
    Lead,
    Message,
    MessageRole,
    Organization,
    Stage,
    utcnow,
)
from app.desk.services.knowledge import search_knowledge
from app.desk.services.llm import LLMProvider
from app.desk.services.party_lookup import inn_is_valid, lookup_party, normalize_inn
from app.desk.services.text_utils import client_reply_after_tools, decode_maybe_escaped, parse_tool_args
from app.desk.services.webhooks_out import fire_handoff_webhook

logger = logging.getLogger(__name__)
_card_wake: contextvars.ContextVar[list[str] | None] = contextvars.ContextVar("card_wake", default=None)

# Detached LLM turns retain a DB session and conversation history until they
# finish. Keep bursts bounded and coalesce duplicate wakes for one conversation.
_DETACHED_TURN_LIMIT = 4
_detached_turns: dict[str, asyncio.Task] = {}
_detached_turn_slots: asyncio.Semaphore | None = None


def _turn_slots() -> asyncio.Semaphore:
    global _detached_turn_slots
    if _detached_turn_slots is None:
        _detached_turn_slots = asyncio.Semaphore(_DETACHED_TURN_LIMIT)
    return _detached_turn_slots


TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "description": "Поиск по базе знаний компании (прайс, FAQ, услуги).",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "update_lead_stage",
            "description": "Перевести лид на стадию воронки по имени стадии.",
            "parameters": {
                "type": "object",
                "properties": {"stage_name": {"type": "string"}},
                "required": ["stage_name"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "set_fields",
            "description": "Сохранить поля квалификации лида.",
            "parameters": {
                "type": "object",
                "properties": {"fields": {"type": "object"}},
                "required": ["fields"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "schedule_followup",
            "description": "Запланировать автокасание через N часов.",
            "parameters": {
                "type": "object",
                "properties": {
                    "hours": {"type": "number"},
                    "message_hint": {"type": "string"},
                },
                "required": ["hours"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "handoff_to_human",
            "description": "Передать диалог живому менеджеру с саммари.",
            "parameters": {
                "type": "object",
                "properties": {"summary": {"type": "string"}},
                "required": ["summary"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "transfer_to_agent",
            "description": "Перенести карточку лида в воронку другого сотрудника. Клиентский чат остаётся здесь, переписки между сотрудниками нет.",
            "parameters": {
                "type": "object",
                "properties": {
                    "agent_name": {"type": "string"},
                    "note": {"type": "string"},
                },
                "required": ["agent_name"],
            },
        },
    },
]


def _org_llm_overrides(org: Organization | None) -> dict[str, Any]:
    if not org:
        return {}
    return dict((org.settings or {}).get("llm") or {})


def _preview(text: str, n: int = 180) -> str:
    text = (text or "").strip().replace("\n", " ")
    return text[:n]


async def ensure_lead_for_conversation(db: AsyncSession, conv: Conversation, agent: Agent | None) -> Lead | None:
    if conv.lead_id:
        lead = await db.get(Lead, conv.lead_id)
        if lead:
            return lead
    if not agent or not agent.pipeline_id:
        return None
    stages = (
        await db.execute(
            select(Stage).where(Stage.pipeline_id == agent.pipeline_id).order_by(Stage.position)
        )
    ).scalars().all()
    if not stages:
        return None
    lead = Lead(
        org_id=conv.org_id,
        pipeline_id=agent.pipeline_id,
        stage_id=stages[0].id,
        owner_agent_id=agent.id,
        conversation_id=conv.id,
        contact_name=conv.contact_name,
        contact_phone=conv.contact_phone,
        contact_email=conv.contact_email,
        channel_kind=conv.channel_kind,
        last_message_preview="",
        fields={},
    )
    db.add(lead)
    await db.flush()
    conv.lead_id = lead.id
    await db.flush()
    return lead


async def _load_conversation(db: AsyncSession, conversation_id: str) -> Conversation | None:
    result = await db.execute(select(Conversation).where(Conversation.id == conversation_id))
    return result.scalar_one_or_none()


async def _load_messages(db: AsyncSession, conversation_id: str) -> list[Message]:
    result = await db.execute(
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at)
    )
    return list(result.scalars().all())


async def process_conversation_turn(
    db: AsyncSession,
    conversation_id: str,
    *,
    trigger: str = "user_message",
    followup_hint: str = "",
) -> Message | None:
    token = _card_wake.set([])
    try:
        return await _process_conversation_turn(
            db,
            conversation_id,
            trigger=trigger,
            followup_hint=followup_hint,
        )
    finally:
        _card_wake.reset(token)


async def _process_conversation_turn(
    db: AsyncSession,
    conversation_id: str,
    *,
    trigger: str = "user_message",
    followup_hint: str = "",
) -> Message | None:
    del trigger
    conv = await _load_conversation(db, conversation_id)
    if not conv:
        return None
    if conv.agent_paused or conv.human_takeover:
        return None

    org = await db.get(Organization, conv.org_id)
    settings = org.settings if org and isinstance(org.settings, dict) else {}
    if not settings.get("agents_autoreply"):
        return None
    may_write = bool(settings.get("agents_messenger_write"))
    if org and org.dialogs_used >= org.dialog_limit:
        reply = Message(
            org_id=conv.org_id,
            conversation_id=conv.id,
            role=MessageRole.assistant,
            content="Лимит диалогов организации исчерпан. Свяжитесь с менеджером WorldCashbox Digital.",
            meta={"reason": "dialog_limit"},
        )
        db.add(reply)
        await db.commit()
        return reply

    agent = await db.get(Agent, conv.agent_id) if conv.agent_id else None
    lead = await ensure_lead_for_conversation(db, conv, agent)
    await db.flush()
    conv = await _load_conversation(db, conversation_id)
    if not conv:
        return None
    message_rows = await _load_messages(db, conversation_id)

    llm = LLMProvider(_org_llm_overrides(org))
    started = time.perf_counter()
    tools_used: list[str] = []

    history = [
        {"role": m.role.value if m.role != MessageRole.operator else "assistant", "content": m.content}
        for m in message_rows[-10:]
        if m.role in (MessageRole.user, MessageRole.assistant, MessageRole.operator, MessageRole.system)
        and not (m.meta or {}).get("typing")
    ]

    sibling_names = await _sibling_agent_names(db, conv.org_id, exclude_id=agent.id if agent else None)
    open_handoff = await _has_open_handoff(db, conv.id)
    latest_client = ""
    for row in reversed(message_rows):
        if row.role == MessageRole.user and (row.content or "").strip():
            latest_client = (row.content or "").strip()
            break
    style_examples = await _manager_style_examples(
        db,
        conv.org_id,
        exclude_conversation_id=conv.id,
        query=latest_client,
    )
    from app.desk.services.manager_study import study_brief_from_org

    study_brief = study_brief_from_org(org)
    system = _build_system_prompt(
        agent,
        lead,
        followup_hint,
        sibling_names=sibling_names,
        handoff_pending=open_handoff,
        may_write_messengers=may_write,
        manager_style_examples=style_examples,
        manager_study_brief=study_brief,
    )
    messages: list[dict[str, Any]] = [{"role": "system", "content": system}, *history]
    study_query = "диалоги менеджеров стиль ответы товары предложения эвотор офд"
    if latest_client:
        study_query = f"диалоги менеджеров {latest_client[:180]}"
    study_chunks = await search_knowledge(db, conv.org_id, study_query, limit=4)
    if study_chunks:
        messages.append(
            {
                "role": "system",
                "content": "Из базы обучения по диалогам менеджеров:\n" + "\n---\n".join(study_chunks),
            }
        )
    if agent and agent.department == "sales" and agent.audience == "client":
        from app.desk.services.site_catalog import catalog_for

        spoken = "\n".join(item["content"] for item in history if item["role"] == "user")
        catalog = await catalog_for(spoken)
        if catalog:
            messages.append(
                {
                    "role": "system",
                    "content": (
                        "Каталог worldcashbox.ru — предлагай клиенту ТОЛЬКО позиции из этого списка, "
                        "названия копируй буквально. Это не текст ответа:\n"
                        + catalog
                    ),
                }
            )

    # Offline / no-key path: still try simple heuristics
    if not llm.enabled:
        reply_text, tools_used = await _offline_agent_logic(
            db, conv, agent, lead, followup_hint, message_rows=message_rows
        )
        return await _persist_assistant(
            db, conv, lead, org, agent, reply_text, tools_used, started, model="offline-stub"
        )

    model_name = (agent.model if agent and agent.model else None) or llm.model
    # Prefer 1 round-trip; second call only if model forgot client-facing text
    first = await llm.chat(messages, model=model_name, tools=TOOLS, temperature=0.3, max_tokens=450)
    tool_calls = first.get("tool_calls") or []
    prompt_tokens = first.get("prompt_tokens", 0)
    completion_tokens = first.get("completion_tokens", 0)
    model = first.get("model") or ""
    if tool_calls:
        for call in tool_calls:
            name = call["function"]["name"]
            args = parse_tool_args(call["function"].get("arguments") or "{}")
            tools_used.append(name)
            await _exec_tool(db, name, args, conv=conv, agent=agent, lead=lead)
        first_text = (first.get("content") or "").strip()
        if first_text:
            reply_text = client_reply_after_tools(tools_used, first_text)
        elif any(t in tools_used for t in ("handoff_to_human", "schedule_followup", "transfer_to_agent")):
            reply_text = client_reply_after_tools(tools_used, "")
        else:
            # Short follow-up only — capped tokens to keep ~+5–8s instead of full second turn
            second = await llm.chat(
                [
                    {
                        "role": "system",
                        "content": (
                            "Короткий ответ клиенту по-русски, 1–2 предложения. "
                            "Без JSON и без упоминания tools."
                        ),
                    },
                    *history[-4:],
                    {
                        "role": "user",
                        "content": f"Внутренние действия: {', '.join(tools_used)}. Ответь клиенту.",
                    },
                ],
                model=model_name,
                tools=None,
                temperature=0.2,
                max_tokens=120,
            )
            reply_text = client_reply_after_tools(tools_used, second.get("content") or "")
            prompt_tokens += second.get("prompt_tokens", 0)
            completion_tokens += second.get("completion_tokens", 0)
            model = second.get("model") or model
    else:
        reply_text = decode_maybe_escaped(first.get("content") or "") or "Чем ещё могу помочь?"

    return await _persist_assistant(
        db,
        conv,
        lead,
        org,
        agent,
        reply_text,
        tools_used,
        started,
        model=model,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
    )


async def _sibling_agent_names(db: AsyncSession, org_id: str, exclude_id: str | None) -> list[str]:
    q = select(Agent).where(Agent.org_id == org_id, Agent.is_active.is_(True))
    agents = (await db.execute(q)).scalars().all()
    return [a.name for a in agents if a.id != exclude_id]


async def _has_open_handoff(db: AsyncSession, conversation_id: str) -> bool:
    row = (
        await db.execute(
            select(Handoff.id).where(
                Handoff.conversation_id == conversation_id,
                Handoff.status == HandoffStatus.open,
            ).limit(1)
        )
    ).scalar_one_or_none()
    return row is not None


def _style_tokens(text: str) -> set[str]:
    return {
        t
        for t in re.findall(r"[а-яёa-z0-9]{3,}", (text or "").casefold())
        if t not in {"это", "для", "или", "как", "что", "чтобы", "есть", "можно", "нужно", "пожалуйста"}
    }


def _style_overlap(query_tokens: set[str], client: str, manager: str) -> float:
    """Сходство в первую очередь с вопросом клиента — чтобы ловить «на такой вопрос отвечали так»."""
    if not query_tokens:
        return 0.0
    client_tokens = _style_tokens(client)
    manager_tokens = _style_tokens(manager)
    client_hit = len(query_tokens & client_tokens)
    manager_hit = len(query_tokens & manager_tokens)
    if not client_hit and not manager_hit:
        return 0.0
    # Вес вопроса клиента выше, чем текста ответа менеджера.
    score = (client_hit * 2.2 + manager_hit * 0.6) / max(len(query_tokens), 1)
    if client.strip():
        score += 0.15
    return score + min(client_hit, 6) * 0.04


async def _manager_style_examples(
    db: AsyncSession,
    org_id: str,
    *,
    exclude_conversation_id: str | None = None,
    query: str = "",
    limit: int = 6,
) -> str:
    """Релевантные пары клиент→менеджер — ориентир стиля под текущий turn."""
    q = (
        select(Message)
        .where(
            Message.org_id == org_id,
            Message.role == MessageRole.operator,
        )
        .order_by(Message.created_at.desc())
        .limit(80)
    )
    if exclude_conversation_id:
        q = q.where(Message.conversation_id != exclude_conversation_id)
    rows = (await db.execute(q)).scalars().all()
    query_tokens = _style_tokens(query)
    scored: list[tuple[float, str]] = []
    for row in rows:
        text = (row.content or "").strip()
        if len(text) < 12:
            continue
        prev = (
            await db.execute(
                select(Message)
                .where(
                    Message.conversation_id == row.conversation_id,
                    Message.created_at < row.created_at,
                    Message.role == MessageRole.user,
                )
                .order_by(Message.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        client = (prev.content or "").strip() if prev else ""
        if not client and query_tokens:
            # Без вопроса клиента связку не выучишь — понижаем приоритет.
            continue
        block = (
            f"Клиент спросил: {client[:280]}\nМенеджер ответил: {text[:280]}"
            if client
            else f"Менеджер: {text[:280]}"
        )
        score = _style_overlap(query_tokens, client, text)
        # Свежесть как слабый tie-break, если overlap слабый.
        age_boost = 0.01 * max(0, 40 - len(scored))
        scored.append((score + age_boost, block))
    if not scored:
        # Фоллбек: свежие хвосты, даже без клиентского контекста.
        for row in rows:
            text = (row.content or "").strip()
            if len(text) < 12:
                continue
            scored.append((0.0, f"Менеджер: {text[:280]}"))
            if len(scored) >= limit:
                break
    if query_tokens:
        scored.sort(key=lambda item: item[0], reverse=True)
    snippets = [block for _, block in scored[:limit]]
    return "\n---\n".join(snippets)


def _build_system_prompt(
    agent: Agent | None,
    lead: Lead | None,
    followup_hint: str,
    *,
    sibling_names: list[str] | None = None,
    handoff_pending: bool = False,
    may_write_messengers: bool = False,
    manager_style_examples: str = "",
    manager_study_brief: str = "",
) -> str:
    if not agent:
        return (
            "Ты сотрудник WorldCashbox первой линии. Отвечай по-русски, коротко и по делу. "
            "Не выдумывай цены без базы знаний. При юридике/54-ФЗ сложным — handoff."
        )
    schema = json.dumps(agent.qualification_schema or {}, ensure_ascii=False)
    fields = json.dumps((lead.fields if lead else {}) or {}, ensure_ascii=False)
    parts = [
        f"Ты — {agent.name}, {agent.role_title}.",
        f"Цель: {agent.goal}",
        f"Тон: {agent.tone}",
        agent.system_prompt or "",
        f"Схема квалификации (обязательные поля): {schema}",
        f"Уже собранные поля лида: {fields}",
        f"Handoff когда: {agent.handoff_when}",
        "Используй инструменты для смены стадии, полей, follow-up, handoff и transfer_to_agent.",
        "transfer_to_agent только переносит карточку в воронку коллеги. В этот чат коллега не входит, клиенту отвечаешь ты.",
        "Источники (оба обязательны, роли разные):",
        "1) Каталог сайта worldcashbox.ru (и CRM-номенклатура, если есть в запросе) — единственный список товаров/услуг, которые можно предлагать. "
        "Названия копируй буквально из каталога. Не подбирай «похожие» модели и не выдумывай позиции, которых нет в списке.",
        "2) Обучение по диалогам менеджеров — связки «что спросил клиент → почему/как ответил менеджер». "
        "Сначала сопоставь текущий вопрос клиента с похожими вопросами в примерах, потом бери ход ответа "
        "(уточнение, оффер, цена, следующий шаг) как ориентир стиля (~не больше части решения). "
        "Запрещено дословно копировать чужие реплики. Лавируй под текущий вопрос, тон и уже собранные поля.",
        "При конфликте диалог vs каталог побеждает каталог.",
        "Цены: для позиции из каталога бери цену из каталога/сайта. Цены из диалогов — доп. ориентир и формулировки, не замена номенклатуре. "
        "Нет суммы в каталоге и в диалогах — не называй цену.",
        "Если ситуация новая — рассуждай самостоятельно в рамках цели агента; при юридике/сложном — handoff.",
        "Отвечай на русском именно на то, что написал клиент сейчас. Готовых реплик нет.",
        "Если вызываешь инструменты — в ТОМ ЖЕ ответе обязательно напиши короткий текст клиенту "
        "(не оставляй пустое сообщение только с tools).",
        "Для фактов из обучения вызывай search_knowledge по запросам вроде «диалоги менеджеров», «эвотор», «офд», «цена».",
    ]
    if manager_study_brief:
        parts.append("Сводка обучения по диалогам менеджеров (ориентир, не скрипт):\n" + manager_study_brief)
    if manager_style_examples:
        parts.append(
            "Похожие связки «вопрос клиента → ответ менеджера» "
            "(сравни с текущим вопросом клиента, возьми логику хода, не копируй текст):\n"
            + manager_style_examples
        )
    if not may_write_messengers:
        parts.append(
            "Сейчас запрещено писать людям в мессенджеры. Текст ответа — черновик для менеджера: "
            "разбери диалог, заполни поля, предложи формулировку. Клиенту это само не уйдёт."
        )
    if handoff_pending:
        parts.append(
            "Заявка УЖЕ передана менеджеру (handoff создан). Не вызывай handoff_to_human снова. "
            "Продолжай отвечать клиенту: сохрани имя/телефон/email через set_fields, "
            "спокойно скажи что менеджер свяжется в рабочее время (обычно в течение дня), "
            "не обещай точное время звонка."
        )
    if sibling_names:
        parts.append(f"Другие сотрудники команды (для transfer_to_agent): {', '.join(sibling_names)}")
    if followup_hint:
        parts.append(f"Это follow-up касание. Подсказка: {followup_hint}")
    return "\n".join(p for p in parts if p)


async def _exec_tool(
    db: AsyncSession,
    name: str,
    args: dict[str, Any],
    *,
    conv: Conversation,
    agent: Agent | None,
    lead: Lead | None,
) -> dict[str, Any]:
    if name == "search_knowledge":
        chunks = await search_knowledge(db, conv.org_id, args.get("query", ""))
        return {"chunks": chunks}

    if name == "set_fields" and lead:
        fields = dict(lead.fields or {})
        fields.update(args.get("fields") or {})
        fields = await _merge_party(fields)
        lead.fields = fields
        flag_modified(lead, "fields")
        if args.get("fields", {}).get("phone"):
            lead.contact_phone = str(args["fields"]["phone"])
            conv.contact_phone = lead.contact_phone
        if args.get("fields", {}).get("email"):
            lead.contact_email = str(args["fields"]["email"])
            conv.contact_email = lead.contact_email
        if args.get("fields", {}).get("name"):
            lead.contact_name = str(args["fields"]["name"])
            conv.contact_name = lead.contact_name
        await db.flush()
        return {"ok": True, "fields": lead.fields}

    if name == "update_lead_stage" and lead and agent and agent.pipeline_id:
        stage_name = (args.get("stage_name") or "").strip().lower()
        stages = (
            await db.execute(select(Stage).where(Stage.pipeline_id == agent.pipeline_id))
        ).scalars().all()
        match = next((s for s in stages if s.name.lower() == stage_name or stage_name in s.name.lower()), None)
        if not match:
            return {"ok": False, "error": "stage_not_found", "available": [s.name for s in stages]}
        lead.stage_id = match.id
        lead.updated_at = utcnow()
        await db.flush()
        return {"ok": True, "stage": match.name}

    if name == "schedule_followup":
        hours = float(args.get("hours") or 24)
        run_at = datetime.now(timezone.utc) + timedelta(hours=hours)
        fu = Followup(
            org_id=conv.org_id,
            conversation_id=conv.id,
            lead_id=lead.id if lead else None,
            run_at=run_at,
            message_hint=args.get("message_hint") or "Напомнить о себе и предложить следующий шаг",
            status=FollowupStatus.scheduled,
        )
        db.add(fu)
        await db.flush()
        return {"ok": True, "followup_id": fu.id, "run_at": run_at.isoformat()}

    if name == "handoff_to_human":
        summary = decode_maybe_escaped(args.get("summary") or "Клиент готов к передаче менеджеру")
        if isinstance(summary, (dict, list)):
            summary = json.dumps(summary, ensure_ascii=False)
        else:
            summary = str(decode_maybe_escaped(summary))
        handoff = Handoff(
            org_id=conv.org_id,
            conversation_id=conv.id,
            lead_id=lead.id if lead else None,
            summary=summary,
            status=HandoffStatus.open,
        )
        db.add(handoff)
        # Не ставим паузу: заявка в очереди менеджеру, первая линия продолжает
        # отвечать клиенту, пока менеджер не возьмёт чат в работу.
        if lead and agent and agent.pipeline_id:
            stages = (
                await db.execute(
                    select(Stage).where(Stage.pipeline_id == agent.pipeline_id).order_by(Stage.position)
                )
            ).scalars().all()
            target = next((s for s in stages if "передан" in s.name.lower() or "менеджер" in s.name.lower()), None)
            if target:
                lead.stage_id = target.id
                lead.updated_at = utcnow()
        await db.flush()
        org = await db.get(Organization, conv.org_id)
        hook = await fire_handoff_webhook(
            org.settings if org else {},
            {
                "event": "handoff",
                "org_id": conv.org_id,
                "conversation_id": conv.id,
                "lead_id": lead.id if lead else None,
                "summary": summary,
                "contact": {
                    "name": conv.contact_name,
                    "phone": conv.contact_phone,
                    "email": conv.contact_email,
                },
                "fields": (lead.fields if lead else {}) or {},
                "channel": conv.channel_kind,
            },
        )
        return {"ok": True, "handoff_id": handoff.id, "webhook": hook}

    if name == "transfer_to_agent":
        target_name = (args.get("agent_name") or "").strip().lower()
        agents = (
            await db.execute(
                select(Agent).where(Agent.org_id == conv.org_id, Agent.is_active.is_(True))
            )
        ).scalars().all()
        target = next((a for a in agents if a.name.lower() == target_name), None)
        if not target:
            return {"ok": False, "error": "agent_not_found", "available": [a.name for a in agents]}
        if not lead:
            return {"ok": False, "error": "no_lead"}
        if not target.pipeline_id:
            return {"ok": False, "error": "target_has_no_pipeline", "agent_name": target.name}
        stages = (
            await db.execute(
                select(Stage).where(Stage.pipeline_id == target.pipeline_id).order_by(Stage.position)
            )
        ).scalars().all()
        if not stages:
            return {"ok": False, "error": "target_pipeline_empty", "agent_name": target.name}
        note = str(args.get("note") or "").strip()
        fields = dict(lead.fields or {}) if isinstance(lead.fields, dict) else {}
        if agent:
            fields["transferred_from"] = agent.name
        if note:
            fields["transfer_note"] = note
        fields["handoff_depth"] = int(fields.get("handoff_depth") or 0) + 1
        fields = await _merge_party(fields)
        lead.fields = fields
        flag_modified(lead, "fields")
        lead.pipeline_id = target.pipeline_id
        lead.stage_id = stages[0].id
        lead.owner_agent_id = target.id
        lead.updated_at = utcnow()
        await db.flush()
        _note_card_work(lead.id)
        return {
            "ok": True,
            "agent_id": target.id,
            "agent_name": target.name,
            "pipeline_id": target.pipeline_id,
            "stage": stages[0].name,
        }

    return {"ok": False, "error": "unknown_tool"}


async def _offline_agent_logic(
    db: AsyncSession,
    conv: Conversation,
    agent: Agent | None,
    lead: Lead | None,
    followup_hint: str,
    *,
    message_rows: list[Message] | None = None,
) -> tuple[str, list[str]]:
    tools_used: list[str] = []
    msgs = message_rows if message_rows is not None else []
    last_user = next((m.content for m in reversed(msgs) if m.role == MessageRole.user), "")
    kb = await search_knowledge(db, conv.org_id, last_user or "касса", limit=2)
    tools_used.append("search_knowledge")

    if lead and agent and agent.pipeline_id:
        # naive stage progression by message count
        user_msgs = sum(1 for m in msgs if m.role == MessageRole.user)
        stages = (
            await db.execute(
                select(Stage).where(Stage.pipeline_id == agent.pipeline_id).order_by(Stage.position)
            )
        ).scalars().all()
        if stages:
            idx = min(user_msgs - 1, len(stages) - 2) if user_msgs else 0
            idx = max(0, idx)
            lead.stage_id = stages[idx].id
            tools_used.append("update_lead_stage")
            # extract rough fields
            fields = dict(lead.fields or {})
            low = last_user.lower()
            if "магазин" in low or "розниц" in low:
                fields["business"] = "розница"
            if "ресторан" in low or "кафе" in low or "общепит" in low:
                fields["business"] = "общепит"
            if "услуг" in low:
                fields.setdefault("business", "услуги")
            if any(c.isdigit() for c in last_user):
                for token in last_user.replace(",", " ").split():
                    if token.isdigit():
                        fields["cash_registers"] = token
                        break
            # city heuristics (RU)
            city_markers = (
                "владивосток",
                "хабаровск",
                "москва",
                "спб",
                "санкт-петербург",
                "новосибирск",
            )
            for city in city_markers:
                if city in low:
                    fields["city"] = city.title() if city != "спб" else "Санкт-Петербург"
                    break
            if "город" in low and "city" not in fields:
                parts = last_user.replace(",", " ").split()
                for i, token in enumerate(parts):
                    if token.lower().startswith("город") and i + 1 < len(parts):
                        fields["city"] = parts[i + 1]
                        break
            if "маркиров" in low:
                fields["marking"] = "да" if "нет" not in low else "нет"
            if fields:
                lead.fields = fields
                await db.flush()
                tools_used.append("set_fields")

            required = (agent.qualification_schema or {}).get("required") or []
            if required and all(fields.get(r) for r in required):
                await _exec_tool(
                    db,
                    "handoff_to_human",
                    {"summary": f"Собраны поля: {json.dumps(fields, ensure_ascii=False)}. Запрос: {last_user[:200]}"},
                    conv=conv,
                    agent=agent,
                    lead=lead,
                )
                tools_used.append("handoff_to_human")
                return (
                    "Спасибо! Собрал данные по заявке и передал живому менеджеру WorldCashbox. "
                    "Он свяжется с вами в рабочее время.",
                    tools_used,
                )

    if followup_hint:
        return (f"Добрый день! Возвращаюсь по вашему запросу. {followup_hint}", tools_used)

    kb_snip = ("\n".join(kb[:2]) if kb else "Мы поставляем и настраиваем онлайн-кассы Эвотор, АТОЛ, POS-системы.")
    return (
        f"Здравствуйте! Я {(agent.name if agent else 'Александр')}, менеджер WorldCashbox.\n\n"
        f"{kb_snip[:400]}\n\n"
        "Чтобы подобрать решение, уточните: сфера (розница/общепит/услуги), сколько касс нужно и город.",
        tools_used,
    )


async def _persist_assistant(
    db: AsyncSession,
    conv: Conversation,
    lead: Lead | None,
    org: Organization | None,
    agent: Agent | None,
    reply_text: str,
    tools_used: list[str],
    started: float,
    *,
    model: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
) -> Message:
    reply = Message(
        org_id=conv.org_id,
        conversation_id=conv.id,
        role=MessageRole.assistant,
        content=reply_text,
        meta={"tools": tools_used, "model": model},
    )
    db.add(reply)
    conv.updated_at = utcnow()
    if lead:
        lead.last_message_preview = _preview(reply_text)
        lead.updated_at = utcnow()
    if org:
        org.dialogs_used += 1
        org.tokens_used += prompt_tokens + completion_tokens
    db.add(
        AgentRunLog(
            org_id=conv.org_id,
            conversation_id=conv.id,
            agent_id=agent.id if agent else None,
            prompt_version=agent.prompt_version if agent else "v1",
            model=model,
            tools_used=tools_used,
            latency_ms=int((time.perf_counter() - started) * 1000),
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
        )
    )
    await db.commit()
    _flush_card_work()
    await db.refresh(reply)
    return reply


async def run_turn_detached(conversation_id: str, *, deliver: bool = False) -> None:
    """Own DB session so the turn survives client disconnect / page refresh."""
    from app.desk.db import SessionLocal
    from app.desk.services.outbound import deliver_to_channel

    try:
        async with _turn_slots():
            async with SessionLocal() as db:
                reply = await process_conversation_turn(db, conversation_id)
                if deliver and reply:
                    conv = await db.get(Conversation, conversation_id)
                    if not conv:
                        return
                    org = await db.get(Organization, conv.org_id)
                    settings = org.settings if org and isinstance(org.settings, dict) else {}
                    # Без явного разрешения агент не пишет людям в мессенджеры.
                    if not settings.get("agents_messenger_write"):
                        return
                    await deliver_to_channel(db, conv, reply.content)
    except Exception:
        logger.exception("background turn failed conversation_id=%s", conversation_id)


def schedule_conversation_turn(conversation_id: str, *, deliver: bool = False) -> None:
    existing = _detached_turns.get(conversation_id)
    if existing and not existing.done():
        return
    task = asyncio.create_task(run_turn_detached(conversation_id, deliver=deliver))
    _detached_turns[conversation_id] = task
    task.add_done_callback(lambda done: _detached_turns.pop(conversation_id, None))


async def ingest_user_message(
    db: AsyncSession,
    *,
    conversation: Conversation,
    content: str,
    meta: dict | None = None,
    run_agent: bool = True,
    wait_for_agent: bool = True,
    deliver_outbound: bool = False,
) -> tuple[Message, Message | None]:
    paused = conversation.agent_paused
    takeover = conversation.human_takeover
    conv_id = conversation.id
    user_msg = Message(
        org_id=conversation.org_id,
        conversation_id=conv_id,
        role=MessageRole.user,
        content=content,
        meta=meta or {},
    )
    db.add(user_msg)
    conversation.updated_at = utcnow()
    if conversation.lead_id:
        lead = await db.get(Lead, conversation.lead_id)
        if lead:
            lead.last_message_preview = _preview(content)
            lead.updated_at = utcnow()
    await db.commit()
    await db.refresh(user_msg)
    assistant = None
    if run_agent and not paused and not takeover:
        org = await db.get(Organization, conversation.org_id)
        settings = org.settings if org and isinstance(org.settings, dict) else {}
        allow_out = bool(deliver_outbound and settings.get("agents_messenger_write"))
        if wait_for_agent:
            assistant = await process_conversation_turn(db, conv_id)
            if allow_out and assistant:
                from app.desk.services.outbound import deliver_to_channel

                await deliver_to_channel(db, conversation, assistant.content)
        else:
            # Page refresh / navigation must not cancel the LLM turn
            schedule_conversation_turn(conv_id, deliver=allow_out)
    return user_msg, assistant


def _note_card_work(lead_id: str) -> None:
    bucket = _card_wake.get()
    if bucket is None or lead_id in bucket:
        return
    bucket.append(lead_id)


def _flush_card_work() -> None:
    bucket = _card_wake.get()
    if not bucket:
        return
    pending = list(bucket)
    bucket.clear()
    for lead_id in pending:
        asyncio.create_task(work_received_card(lead_id))


async def _merge_party(fields: dict[str, Any]) -> dict[str, Any]:
    inn = normalize_inn(str(fields.get("inn") or ""))
    if not inn_is_valid(inn):
        return fields
    current = fields.get("party") if isinstance(fields.get("party"), dict) else {}
    if current.get("inn") == inn and current.get("found"):
        return fields
    party = await lookup_party(inn)
    fields["party"] = party
    if party.get("found") and party.get("name") and not fields.get("company"):
        fields["company"] = party["name"]
    return fields


def _json_object(text: str) -> dict[str, Any]:
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        if raw.lower().startswith("json"):
            raw = raw[4:]
        raw = raw.strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        return {}
    try:
        data = json.loads(raw[start : end + 1])
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


async def work_received_card(lead_id: str) -> None:
    """Отдел, получивший карточку, сам начинает свою часть. В чат клиента не пишет."""
    token = _card_wake.set([])
    try:
        await _work_received_card(lead_id)
    except Exception:
        logger.exception("card work failed lead_id=%s", lead_id)
    finally:
        _card_wake.reset(token)


async def _work_received_card(lead_id: str) -> None:
    from app.desk.db import SessionLocal

    async with SessionLocal() as db:
        lead = await db.get(Lead, lead_id)
        if not lead or not lead.owner_agent_id:
            return
        agent = await db.get(Agent, lead.owner_agent_id)
        if not agent or not agent.is_active:
            return
        fields = dict(lead.fields or {}) if isinstance(lead.fields, dict) else {}
        if int(fields.get("handoff_depth") or 0) > 4:
            return
        runs = [row for row in (fields.get("work_runs") or []) if isinstance(row, dict)]
        if sum(1 for row in runs if row.get("agent_id") == agent.id) >= 2:
            return
        fields = await _merge_party(fields)
        lead.fields = fields
        flag_modified(lead, "fields")
        await db.commit()

        lead = await db.get(Lead, lead_id)
        agent = await db.get(Agent, lead.owner_agent_id) if lead and lead.owner_agent_id else None
        if not lead or not agent:
            return
        org = await db.get(Organization, lead.org_id)
        stages = (
            await db.execute(
                select(Stage).where(Stage.pipeline_id == agent.pipeline_id).order_by(Stage.position)
            )
        ).scalars().all() if agent.pipeline_id else []
        stage_names = [stage.name for stage in stages]
        fields = dict(lead.fields or {}) if isinstance(lead.fields, dict) else {}
        llm = LLMProvider(_org_llm_overrides(org))
        system = (
            f"Ты — {agent.name}, {agent.role_title}. {agent.goal}\n{agent.system_prompt or ''}\n"
            "Тебе передали карточку другого отдела. С коллегами не переписываешься и клиенту не пишешь.\n"
            "Сделай только следующий шаг по полям карточки. Не пиши, что счёт, договор или поставка уже готовы, если этого нет в полях.\n"
            "Верни только JSON без markdown:\n"
            '{"note":"следующий шаг","stage":"стадия своей воронки или пусто",'
            '"pass_to":"","pass_note":""}\n'
            "pass_to оставляй пустым: карточку дальше передаёт следующий запуск, не этот.\n"
            f"Стадии твоей воронки: {stage_names or 'нет'}"
        )
        user = (
            f"Карточка:\n{json.dumps(fields, ensure_ascii=False)[:4000]}\n"
            f"От кого: {fields.get('transferred_from') or 'не указано'}. "
            f"Пометка: {fields.get('transfer_note') or 'нет'}."
        )
        note = "Взял карточку в работу"
        stage_name = ""
        pass_to = ""
        pass_note = ""
        if llm.enabled:
            result = await llm.chat(
                [{"role": "system", "content": system}, {"role": "user", "content": user}],
                temperature=0.2,
                max_tokens=500,
                reasoning_effort="none",
                request_timeout=40,
            )
            data = _json_object(str(result.get("content") or ""))
            note = str(data.get("note") or note).strip()[:500]
            stage_name = str(data.get("stage") or "").strip()
            pass_to = str(data.get("pass_to") or "").strip()
            pass_note = str(data.get("pass_note") or "").strip()[:300]
        elif len(stages) > 1:
            stage_name = stages[1].name
        prior = [row for row in (fields.get("work_runs") or []) if isinstance(row, dict)]
        first_touch = not any(row.get("agent_id") == agent.id for row in prior)
        if first_touch:
            pass_to = ""
            pass_note = ""
            if len(stages) > 1:
                stage_name = stages[1].name
            if any(word in note.lower() for word in ("закрыт", "выставил", "отгруз", "поставил")):
                detail = str(fields.get("transfer_note") or "подбор")
                if any(word in detail.lower() for word in ("закрыт", "выставил", "отгруз", "поставил")):
                    detail = "подбор"
                note = f"Взял заявку в работу: {detail}."

        lead = await db.get(Lead, lead_id)
        if not lead:
            return
        fields = dict(lead.fields or {}) if isinstance(lead.fields, dict) else {}
        runs = [row for row in (fields.get("work_runs") or []) if isinstance(row, dict)]
        runs.append(
            {
                "agent_id": agent.id,
                "agent": agent.name,
                "note": note,
                "at": utcnow().isoformat(),
            }
        )
        fields["work_runs"] = runs[-8:]
        fields["agent_work"] = runs[-1]
        lead.fields = fields
        flag_modified(lead, "fields")
        if stage_name and stages:
            match = next(
                (stage for stage in stages if stage.name.lower() == stage_name.lower() or stage_name.lower() in stage.name.lower()),
                None,
            )
            if match:
                lead.stage_id = match.id
        elif stages and lead.stage_id == stages[0].id and len(stages) > 1:
            lead.stage_id = stages[1].id
        lead.updated_at = utcnow()
        await db.commit()

        if not pass_to or pass_to.lower() == agent.name.lower() or not lead.conversation_id:
            return
        conv = await db.get(Conversation, lead.conversation_id)
        lead = await db.get(Lead, lead_id)
        if not conv or not lead:
            return
        moved = await _exec_tool(
            db,
            "transfer_to_agent",
            {"agent_name": pass_to, "note": pass_note or note},
            conv=conv,
            agent=agent,
            lead=lead,
        )
        if not moved.get("ok"):
            return
        await db.commit()
        _flush_card_work()
