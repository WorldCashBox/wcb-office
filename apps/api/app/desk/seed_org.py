"""Default desk agents for an Office organization. No logins and no passwords."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import Agent, Channel, ChannelKind, CrmRecord, KnowledgeSource, Organization, Pipeline, Stage
from app.desk.seed_funnel import (
    ACCOUNTING_INTERNAL,
    ACCOUNTING_KB,
    ALEXANDER_QUALIFICATION,
    ALEXANDER_SYSTEM,
    DEFAULT_STAGES,
    DIGITAL_SYSTEM,
    EVGENY_SYSTEM,
    SALES_INTERNAL,
    SUPPLY_STAGES,
    WCB_KNOWLEDGE,
)
from app.desk.services.knowledge import ingest_text


async def _pipeline(db: AsyncSession, org_id: str, name: str, *, default: bool, stages: list[tuple[str, str, bool]]) -> Pipeline:
    row = (
        await db.execute(select(Pipeline).where(Pipeline.org_id == org_id, Pipeline.name == name))
    ).scalar_one_or_none()
    if row:
        return row
    row = Pipeline(org_id=org_id, name=name, is_default=default)
    db.add(row)
    await db.flush()
    for i, (stage_name, color, terminal) in enumerate(stages):
        db.add(Stage(pipeline_id=row.id, name=stage_name, color=color, position=i, is_terminal=terminal))
    return row


async def _agent(
    db: AsyncSession,
    org_id: str,
    name: str,
    *,
    role_title: str,
    department: str,
    audience: str,
    goal: str,
    system_prompt: str,
    pipeline_id: str | None,
    qualification_schema: dict | None = None,
    handoff_when: str = "",
) -> Agent | None:
    row = (
        await db.execute(select(Agent).where(Agent.org_id == org_id, Agent.name == name))
    ).scalar_one_or_none()
    if row:
        return row
    removed = (
        await db.execute(
            select(CrmRecord.id).where(
                CrmRecord.org_id == org_id,
                CrmRecord.bucket == "removed_agents",
                CrmRecord.key == name,
            )
        )
    ).scalar_one_or_none()
    if removed:
        return None
    row = Agent(
        org_id=org_id,
        name=name,
        role_title=role_title,
        department=department,
        audience=audience,
        goal=goal,
        tone="деловой, ясный",
        system_prompt=system_prompt,
        qualification_schema=qualification_schema or {},
        handoff_when=handoff_when,
        pipeline_id=pipeline_id,
        is_active=True,
    )
    db.add(row)
    await db.flush()
    return row


async def _channel(
    db: AsyncSession,
    org_id: str,
    name: str,
    *,
    kind: ChannelKind,
    agent_id: str,
    config: dict,
    is_active: bool,
) -> None:
    row = (
        await db.execute(select(Channel).where(Channel.org_id == org_id, Channel.name == name))
    ).scalar_one_or_none()
    if row:
        return
    db.add(
        Channel(
            org_id=org_id,
            kind=kind,
            name=name,
            agent_id=agent_id,
            config=config,
            is_active=is_active,
        )
    )


async def ensure_default_desk(db: AsyncSession, org: Organization) -> None:
    sales = await _pipeline(db, org.id, "Продажи оборудования", default=True, stages=DEFAULT_STAGES)
    supply = await _pipeline(db, org.id, "Снабжение", default=False, stages=SUPPLY_STAGES)
    alexander = await _agent(
        db,
        org.id,
        "Александр",
        role_title="Менеджер по продажам",
        department="sales",
        audience="client",
        goal="Вести продажу по словам клиента. Цены и наличие брать с worldcashbox.ru.",
        system_prompt=ALEXANDER_SYSTEM,
        pipeline_id=sales.id,
        qualification_schema=ALEXANDER_QUALIFICATION,
        handoff_when="Клиент просит человека, конфликт или госзакупка",
    )
    await _agent(
        db,
        org.id,
        "Digital",
        role_title="Консультант Digital (CRM / сайты / боты)",
        department="digital",
        audience="client",
        goal="Квалифицировать запрос на CRM/сайт/бота и передать менеджеру Digital",
        system_prompt=DIGITAL_SYSTEM,
        pipeline_id=sales.id,
        handoff_when="Собраны business, need, city или клиент просит человека",
    )
    evgeny = await _agent(
        db,
        org.id,
        "Евгений",
        role_title="Снабженец",
        department="supply",
        audience="client",
        goal="Закрыть поставку по карточке, которую передал продавец: подбор, счёт, отгрузка",
        system_prompt=EVGENY_SYSTEM,
        pipeline_id=supply.id,
    )
    await _agent(
        db,
        org.id,
        "Ольга",
        role_title="Бухгалтер (внутренняя поддержка)",
        department="accounting",
        audience="internal",
        goal="Помогать сотрудникам по счетам, актам и типовым бухгалтерским вопросам",
        system_prompt=ACCOUNTING_INTERNAL,
        pipeline_id=None,
    )
    await _agent(
        db,
        org.id,
        "Помощник продаж",
        role_title="Помощник менеджера",
        department="sales",
        audience="internal",
        goal="Помогать менеджеру продавать и квалифицировать",
        system_prompt=SALES_INTERNAL,
        pipeline_id=sales.id,
    )
    if alexander:
        await _channel(
            db,
            org.id,
            "Сайт WorldCashbox",
            kind=ChannelKind.web,
            agent_id=alexander.id,
            config={"public_key": org.public_key},
            is_active=True,
        )
        await _channel(
            db,
            org.id,
            "Telegram (тестовый бот)",
            kind=ChannelKind.telegram,
            agent_id=alexander.id,
            config={"bot_token": "", "webhook_url": ""},
            is_active=False,
        )
        await _channel(
            db,
            org.id,
            "WhatsApp (Wazzup)",
            kind=ChannelKind.whatsapp,
            agent_id=alexander.id,
            config={"webhook_secret": "", "webhook_url": ""},
            is_active=False,
        )
        await _channel(
            db,
            org.id,
            "Почта продаж",
            kind=ChannelKind.email,
            agent_id=alexander.id,
            config={},
            is_active=True,
        )
    if evgeny:
        await _channel(
            db,
            org.id,
            "Почта снабжения",
            kind=ChannelKind.email,
            agent_id=evgeny.id,
            config={},
            is_active=True,
        )
        await _channel(
            db,
            org.id,
            "Telegram снабжения",
            kind=ChannelKind.telegram,
            agent_id=evgeny.id,
            config={},
            is_active=True,
        )
    await db.commit()

    playbook = (
        await db.execute(
            select(KnowledgeSource).where(
                KnowledgeSource.org_id == org.id,
                KnowledgeSource.title == "WorldCashbox playbook",
            )
        )
    ).scalar_one_or_none()
    if playbook is None:
        await ingest_text(
            db,
            org_id=org.id,
            title="WorldCashbox playbook",
            kind="text",
            source_ref="seed",
            content=WCB_KNOWLEDGE,
        )
    accounting = (
        await db.execute(
            select(KnowledgeSource).where(
                KnowledgeSource.org_id == org.id,
                KnowledgeSource.title == "Бухгалтерия — шпаргалка",
            )
        )
    ).scalar_one_or_none()
    if accounting is None:
        await ingest_text(
            db,
            org_id=org.id,
            title="Бухгалтерия — шпаргалка",
            kind="text",
            source_ref="seed",
            content=ACCOUNTING_KB,
        )
