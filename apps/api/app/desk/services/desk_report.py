"""Сводка площадки и PDF-отчёт для кабинета."""

from __future__ import annotations

import uuid
from collections import Counter
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen import canvas
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import Agent, Lead, Pipeline, Stage
from app.desk.services.documents import _docs_root
from app.desk.services.invoice_pdf import _fonts


async def platform_brief(db: AsyncSession, org_id: str) -> str:
    agents = (
        await db.execute(select(Agent).where(Agent.org_id == org_id, Agent.is_active.is_(True)).order_by(Agent.name))
    ).scalars().all()
    pipelines = (
        await db.execute(select(Pipeline).where(Pipeline.org_id == org_id).order_by(Pipeline.name))
    ).scalars().all()
    stages = (
        await db.execute(select(Stage).where(Stage.pipeline_id.in_([item.id for item in pipelines])).order_by(Stage.position))
    ).scalars().all() if pipelines else []
    leads = (
        await db.execute(select(Lead).where(Lead.org_id == org_id).order_by(Lead.updated_at.desc()).limit(80))
    ).scalars().all()

    stage_by_id = {stage.id: stage for stage in stages}
    pipe_by_id = {pipe.id: pipe for pipe in pipelines}
    agent_by_id = {agent.id: agent for agent in agents}
    counts: Counter[tuple[str, str]] = Counter()
    owned: Counter[str] = Counter()
    for lead in leads:
        stage = stage_by_id.get(lead.stage_id)
        pipe = pipe_by_id.get(lead.pipeline_id)
        counts[(pipe.name if pipe else "без воронки", stage.name if stage else "без стадии")] += 1
        if lead.owner_agent_id:
            owned[lead.owner_agent_id] += 1

    lines = [f"Карточек в выборке: {len(leads)} (последние по обновлению).", "Воронки:"]
    for pipe in pipelines:
        lines.append(f"- {pipe.name}")
        for stage in [item for item in stages if item.pipeline_id == pipe.id]:
            lines.append(f"  {stage.name}: {counts.get((pipe.name, stage.name), 0)}")
    lines.append("Сотрудники:")
    for agent in agents:
        pipe = pipe_by_id.get(agent.pipeline_id or "")
        lines.append(
            f"- {agent.name}, {agent.role_title}, {agent.department}, "
            f"воронка: {pipe.name if pipe else 'нет'}, карточек: {owned.get(agent.id, 0)}"
        )
    lines.append("Карточки:")
    for lead in leads[:40]:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        work = fields.get("agent_work") if isinstance(fields.get("agent_work"), dict) else {}
        party = fields.get("party") if isinstance(fields.get("party"), dict) else {}
        owner = agent_by_id.get(lead.owner_agent_id or "")
        stage = stage_by_id.get(lead.stage_id)
        pipe = pipe_by_id.get(lead.pipeline_id)
        note = str(work.get("note") or fields.get("transfer_note") or lead.last_message_preview or "")[:180]
        company = str(party.get("name") or fields.get("company") or "")
        lines.append(
            f"- {lead.contact_name or 'без имени'}"
            f"{' / ' + company if company else ''}"
            f" | {pipe.name if pipe else '—'}"
            f" / {stage.name if stage else '—'}"
            f" | {owner.name if owner else 'без владельца'}"
            f" | {note}"
        )
    return "\n".join(lines)[:14000]


def write_report_pdf(org_id: str, title: str, body: str) -> dict[str, str]:
    _fonts()
    folder = _docs_root() / org_id
    folder.mkdir(parents=True, exist_ok=True)
    name = f"report-{uuid.uuid4().hex[:8]}.pdf"
    path = folder / name
    page = canvas.Canvas(str(path), pagesize=A4)
    width, height = A4
    margin = 48
    max_width = width - margin * 2

    def new_page(first: bool) -> float:
        if not first:
            page.showPage()
        page.setFont("Arial-Bold", 16 if first else 12)
        page.drawString(margin, height - margin, title if first else title + " — продолжение")
        return height - margin - 28

    y = new_page(True)
    page.setFont("Arial", 11)
    for raw in (body or "").splitlines():
        line = raw.strip() or " "
        chunks = _wrap(line, "Arial", 11, max_width)
        for chunk in chunks:
            if y < margin:
                y = new_page(False)
                page.setFont("Arial", 11)
            page.drawString(margin, y, chunk)
            y -= 15
        y -= 4
    page.save()
    return {"url": f"/api/v1/desk/workspace/files/{name}", "name": f"{title}.pdf"}


def _wrap(text: str, font: str, size: int, max_width: float) -> list[str]:
    words = text.split()
    if not words:
        return [" "]
    lines: list[str] = []
    current = words[0]
    for word in words[1:]:
        trial = f"{current} {word}"
        if stringWidth(trial, font, size) <= max_width:
            current = trial
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines


def wants_report(message: str) -> bool:
    low = (message or "").casefold()
    return any(word in low for word in ("проанализ", "анализ", "отчёт", "отчет", "документ", "сводк"))
