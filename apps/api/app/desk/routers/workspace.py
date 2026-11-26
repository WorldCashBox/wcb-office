"""Кабинет: диалог с нейросетью по всей площадке. Переписка хранится в базе."""

from __future__ import annotations

import re
from datetime import datetime, timezone

import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, DeskThread, Organization, utcnow
from app.desk.schemas import WorkspaceAskIn, WorkspaceAskOut
from app.desk.services.desk_report import platform_brief, wants_report, write_report_pdf
from app.desk.services.documents import _docs_root
from app.desk.services.knowledge import search_knowledge
from app.desk.services.llm import LLMProvider

router = APIRouter(prefix="/desk/workspace", tags=["workspace"])
log = logging.getLogger(__name__)

DEPT_LABEL = {
    "sales": "продажи",
    "accounting": "бухгалтерия",
    "digital": "Digital",
    "general": "общее",
}


@router.get("/specialists")
async def list_specialists(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    rows = (
        await db.execute(
            select(Agent).where(Agent.org_id == auth.org.id, Agent.is_active.is_(True)).order_by(Agent.name)
        )
    ).scalars().all()
    return [
        {
            "id": a.id,
            "name": a.name,
            "role_title": a.role_title,
            "department": getattr(a, "department", None) or "sales",
            "audience": getattr(a, "audience", None) or "client",
            "department_label": DEPT_LABEL.get(getattr(a, "department", None) or "sales", a.department),
        }
        for a in rows
    ]


@router.post("/ask", response_model=WorkspaceAskOut)
async def ask_specialist(
    body: WorkspaceAskIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> WorkspaceAskOut:
    message = (body.message or "").strip()
    if not message:
        raise HTTPException(400, "Пустой запрос")

    agent: Agent | None = None
    if body.agent_id:
        agent = await db.get(Agent, body.agent_id)
        if not agent or agent.org_id != auth.org.id:
            raise HTTPException(404, "Сотрудник не найден")
    else:
        dept = (body.department or getattr(auth.membership, "department", None) or "sales").strip()
        # Prefer internal specialist for this department, else any active in dept
        q = select(Agent).where(
            Agent.org_id == auth.org.id,
            Agent.is_active.is_(True),
            Agent.department == dept,
        )
        candidates = list((await db.execute(q)).scalars().all())
        agent = next((a for a in candidates if getattr(a, "audience", "client") == "internal"), None)
        if not agent and candidates:
            agent = candidates[0]
        if not agent:
            agent = (
                await db.execute(
                    select(Agent).where(Agent.org_id == auth.org.id, Agent.is_active.is_(True))
                )
            ).scalars().first()
    if not agent:
        raise HTTPException(404, "Нет доступных специалистов")

    org = await db.get(Organization, auth.org.id)
    kb = await search_knowledge(db, auth.org.id, message, limit=4)
    kb_block = "\n".join(f"- {x}" for x in kb) if kb else "В базе знаний по запросу ничего не найдено."

    system = (
        f"Ты — {agent.name}, {agent.role_title} (сфера: {DEPT_LABEL.get(agent.department, agent.department)}).\n"
        f"{agent.system_prompt or ''}\n"
        "Сейчас ты помогаешь СОТРУДНИКУ WorldCashbox внутри компании, не клиенту с улицы.\n"
        "Отвечай по-русски, коротко и по делу. Не называй себя нейросетью или ИИ.\n"
        "Опирайся на базу знаний ниже; если данных нет — скажи честно и предложи, что уточнить.\n"
        f"База знаний:\n{kb_block}"
    )

    history = [
        {"role": h.get("role", "user"), "content": h.get("content", "")}
        for h in (body.history or [])[-12:]
        if h.get("content")
    ]
    messages = [{"role": "system", "content": system}, *history, {"role": "user", "content": message}]

    llm = LLMProvider(dict((org.settings or {}).get("llm") or {}) if org else {})
    model = agent.model or llm.model
    result = await llm.chat(messages, model=model, tools=None)
    reply = (result.get("content") or "").strip() or "Не удалось сформулировать ответ. Уточните вопрос."

    return WorkspaceAskOut(
        reply=reply,
        agent_id=agent.id,
        agent_name=agent.name,
        department=agent.department or "sales",
    )


def _thread_out(row: DeskThread) -> dict:
    return {
        "id": row.id,
        "title": row.title,
        "messages": row.messages or [],
        "updated_at": row.updated_at.isoformat() if row.updated_at else "",
    }


async def _own_thread(db: AsyncSession, auth: AuthContext, thread_id: str) -> DeskThread:
    row = await db.get(DeskThread, thread_id)
    if not row or row.org_id != auth.org.id or row.user_id != auth.user.id:
        raise HTTPException(404, "Диалог не найден")
    return row


@router.get("/threads")
async def list_threads(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[dict]:
    rows = (
        await db.execute(
            select(DeskThread)
            .where(DeskThread.org_id == auth.org.id, DeskThread.user_id == auth.user.id)
            .order_by(DeskThread.updated_at.desc())
        )
    ).scalars().all()
    return [_thread_out(row) for row in rows]


@router.post("/threads")
async def create_thread(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = DeskThread(org_id=auth.org.id, user_id=auth.user.id, title="Новый диалог", messages=[])
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _thread_out(row)


@router.delete("/threads/{thread_id}")
async def delete_thread(
    thread_id: str,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await _own_thread(db, auth, thread_id)
    await db.delete(row)
    await db.commit()
    return {"ok": True}


def _llm_failure(exc: Exception) -> str:
    if isinstance(exc, httpx.TimeoutException):
        log.warning("desk workspace llm timeout")
        return "Модель не ответила вовремя."
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        detail = ""
        try:
            body = exc.response.json()
            raw = body.get("error") if isinstance(body, dict) else ""
            if isinstance(raw, dict):
                raw = raw.get("message") or raw.get("code") or ""
            detail = str(raw or "")[:200]
        except Exception:
            detail = ""
        if "xai-" in detail.lower():
            detail = ""
        log.warning("desk workspace llm http %s", code)
        if code == 401:
            return "xAI не принял ключ."
        if code == 403:
            return f"Ключ дошёл, но xAI запретил запрос. {detail}".strip()
        return f"xAI ответил {code}. {detail}".strip()
    name = exc.__class__.__name__
    log.warning("desk workspace llm failed: %s", name)
    if name in {"LocalProtocolError", "InvalidHeader", "ProtocolError"}:
        return "Ключ сохранился с разрывом строки. Вставьте его ещё раз: снизу должно быть около 84 символов."
    if isinstance(exc, httpx.RequestError):
        return "Связь с xAI оборвалась до ответа."
    return f"Запрос к модели не выполнился ({name})."


@router.post("/threads/{thread_id}/ask")
async def ask_thread(
    thread_id: str,
    body: WorkspaceAskIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    message = (body.message or "").strip()
    if not message:
        raise HTTPException(400, "Пустой запрос")
    row = await _own_thread(db, auth, thread_id)
    messages = [item for item in (row.messages or []) if isinstance(item, dict)]
    messages.append({"role": "user", "content": message, "at": _now()})
    if row.title == "Новый диалог":
        row.title = message[:80]
    brief = await platform_brief(db, auth.org.id)
    org = await db.get(Organization, auth.org.id)
    row.messages = messages
    flag_modified(row, "messages")
    row.updated_at = utcnow()
    await db.commit()

    history = [
        {"role": item.get("role") or "user", "content": str(item.get("content") or "")}
        for item in messages[-12:]
        if item.get("content")
    ]
    system = (
        "Ты аналитик площадки WorldCashbox. Отвечаешь владельцу и сотрудникам по фактам ниже.\n"
        "Не выдумывай числа, имена и стадии. Если факта нет — так и скажи.\n"
        "На просьбу проанализировать воронки, сотрудников или CRM дай вывод, затем пункты: что идёт, где пусто, что сделать.\n"
        "Пиши по-русски, конкретно.\n\n"
        f"Факты площадки:\n{brief}"
    )
    llm = LLMProvider(dict((org.settings or {}).get("llm") or {}) if org else {})
    try:
        result = await llm.chat(
            [{"role": "system", "content": system}, *history],
            temperature=0.2,
            max_tokens=1400,
            reasoning_effort="low",
            request_timeout=50.0,
        )
        reply = str(result.get("content") or "").strip()
    except Exception as exc:
        reply = _llm_failure(exc)
        if "ключ" in reply.lower():
            reply = f"{reply} Берётся ключ {llm.key_source}, длина {len(llm.api_key)}."
    if not reply:
        status = str((result.get("raw") or {}).get("status") or "пусто")
        reply = f"Модель вернула пустой текст ({status})."

    document = None
    if wants_report(message):
        try:
            document = write_report_pdf(auth.org.id, row.title[:80] or "Отчёт", f"{reply}\n\nФакты:\n{brief}")
        except Exception:
            document = None
    messages.append(
        {
            "role": "assistant",
            "content": reply,
            "at": _now(),
            "document": document,
        }
    )
    row = await _own_thread(db, auth, thread_id)
    row.messages = messages[-40:]
    flag_modified(row, "messages")
    row.updated_at = utcnow()
    await db.commit()
    await db.refresh(row)
    return _thread_out(row)


_REPORT_NAME = re.compile(r"^report-[a-f0-9]{8}\.pdf$")


@router.get("/files/{name}")
async def desk_file(name: str, auth: AuthContext = Depends(get_current_auth)):
    if not _REPORT_NAME.match(name):
        raise HTTPException(404, "Документ не найден")
    path = (_docs_root() / auth.org.id / name).resolve()
    root = (_docs_root() / auth.org.id).resolve()
    if root not in path.parents or not path.is_file():
        raise HTTPException(404, "Документ не найден")
    return FileResponse(path, media_type="application/pdf", filename=name, content_disposition_type="inline")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
