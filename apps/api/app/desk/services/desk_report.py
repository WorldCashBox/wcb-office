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
    lines.append("Звонки в карточках CRM:")
    call_lines: list[str] = []
    task_lines: list[str] = []
    for lead in leads:
        fields = lead.fields if isinstance(lead.fields, dict) else {}
        who = lead.contact_name or "без имени"
        for call in fields.get("calls") if isinstance(fields.get("calls"), list) else []:
            if not isinstance(call, dict):
                continue
            if call.get("missed"):
                direction = "пропущенный"
            elif call.get("dir") == "out":
                direction = "исходящий"
            else:
                direction = "входящий"
            summary = str(call.get("summary") or call.get("transcript") or "")[:160]
            call_lines.append(f"- {who}: {direction}. {summary}".rstrip())
        for task in fields.get("tasks") if isinstance(fields.get("tasks"), list) else []:
            if not isinstance(task, dict):
                continue
            title = str(task.get("title") or task.get("text") or "")[:160]
            owner = str(task.get("who") or "")
            if title:
                task_lines.append(f"- {who}: {title}" + (f", {owner}" if owner else ""))
    lines.extend(call_lines[:40] or ["- записей нет"])
    lines.append("Задачи в карточках CRM:")
    lines.extend(task_lines[:40] or ["- записей нет"])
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


async def office_brief(db: AsyncSession, org_slug: str, user_id: str) -> str:
    """Clients, deals, calls and this employee's chats. Not the CRM card list."""
    from app.models import (
        Client,
        ClientDeal,
        ClientInteraction,
        Conversation,
        ConversationMember,
        FinanceDayLog,
        MailingCampaign,
        Message,
        Project,
        User as OfficeUser,
    )

    clients = (
        await db.execute(
            select(Client)
            .where(Client.org_id == org_slug, Client.deleted_at.is_(None))
            .order_by(Client.updated_at.desc())
            .limit(40)
        )
    ).scalars().all()
    owner_ids = {row.owner_id for row in clients if row.owner_id}
    owners: dict[str, str] = {}
    if owner_ids:
        people = (await db.execute(select(OfficeUser).where(OfficeUser.id.in_(owner_ids)))).scalars().all()
        owners = {person.id: person.name for person in people}
    by_status: Counter[str] = Counter(row.status or "без статуса" for row in clients)
    lines = ["Клиенты офиса:"]
    if not clients:
        lines.append("- записей нет")
    else:
        lines.append("Статусы: " + ", ".join(f"{name} {count}" for name, count in by_status.most_common()))
        for row in clients[:25]:
            owner = owners.get(row.owner_id or "", "без ответственного")
            lines.append(f"- {row.name}, {row.status}, ИНН {row.inn or 'нет'}, {owner}")

    deals = (
        await db.execute(
            select(ClientDeal)
            .where(ClientDeal.org_id == org_slug, ClientDeal.status == "open", ClientDeal.deleted_at.is_(None))
            .order_by(ClientDeal.created_at.desc())
            .limit(20)
        )
    ).scalars().all()
    lines.append("Открытые сделки клиентов:")
    if not deals:
        lines.append("- записей нет")
    else:
        for row in deals:
            lines.append(f"- {row.title}, {row.product or 'без продукта'}, {row.amount:g}, {row.status}")

    calls = (
        await db.execute(
            select(ClientInteraction, Client.name)
            .join(Client, Client.id == ClientInteraction.client_id)
            .where(ClientInteraction.org_id == org_slug, ClientInteraction.kind == "call")
            .order_by(ClientInteraction.occurred_at.desc())
            .limit(20)
        )
    ).all()
    lines.append("Звонки в карточке клиента офиса:")
    if not calls:
        lines.append("- записей нет")
    else:
        for interaction, client_name in calls:
            lines.append(f"- {client_name}: {str(interaction.body or '')[:160]}")

    chats = (
        await db.execute(
            select(Conversation)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .where(Conversation.org_id == org_slug, ConversationMember.user_id == user_id)
            .order_by(Conversation.last_message_at.desc().nulls_last())
            .limit(12)
        )
    ).scalars().all()
    lines.append("Переписка этого сотрудника:")
    if not chats:
        lines.append("- диалогов нет")
    else:
        for chat in chats:
            last = (
                await db.execute(
                    select(Message)
                    .where(Message.conversation_id == chat.id)
                    .order_by(Message.created_at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            title = chat.title or chat.kind or "диалог"
            body = str(last.body or "")[:160] if last else ""
            lines.append(f"- {title}: {body}")

    staff = (
        await db.execute(
            select(OfficeUser)
            .where(OfficeUser.org_id == org_slug, OfficeUser.deleted_at.is_(None))
            .order_by(OfficeUser.name)
            .limit(40)
        )
    ).scalars().all()
    lines.append("Люди офиса:")
    if not staff:
        lines.append("- записей нет")
    else:
        for person in staff:
            lines.append(f"- {person.name}, {person.role}")

    campaigns = (
        await db.execute(
            select(MailingCampaign)
            .where(MailingCampaign.org_id == org_slug)
            .order_by(MailingCampaign.created_at.desc())
            .limit(15)
        )
    ).scalars().all()
    lines.append("Рассылки:")
    if not campaigns:
        lines.append("- записей нет")
    else:
        for campaign in campaigns:
            lines.append(f"- {campaign.name}, {campaign.status}, тема: {campaign.subject[:120]}")

    projects = (
        await db.execute(
            select(Project).where(Project.deleted_at.is_(None)).order_by(Project.name).limit(20)
        )
    ).scalars().all()
    lines.append("База знаний, проекты:")
    if not projects:
        lines.append("- записей нет")
    else:
        for project in projects:
            lines.append(f"- {project.name}, {project.status}, {str(project.summary or '')[:120]}")

    asker = await db.get(OfficeUser, user_id)
    if asker and asker.role in {"admin", "owner", "integrator"}:
        latest = (
            await db.execute(
                select(FinanceDayLog)
                .where(FinanceDayLog.org_id == org_slug)
                .order_by(FinanceDayLog.day.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        lines.append("Финансы, последний день:")
        if latest is None:
            lines.append("- записей нет")
        else:
            lines.append(
                f"- {latest.day}: месяц {latest.total_month:g}, Beget {latest.beget_balance}, Reg.ru {latest.regru_balance}"
            )
    return "\n".join(lines)[:12000]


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
