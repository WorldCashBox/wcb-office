from __future__ import annotations

import enum
import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.desk.base import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return str(uuid.uuid4())


def public_key() -> str:
    return "pk_" + secrets.token_urlsafe(24)


def secret_token() -> str:
    return secrets.token_urlsafe(32)


class MembershipRole(str, enum.Enum):
    owner = "owner"
    admin = "admin"
    sales = "sales"  # менеджер продаж
    accountant = "accountant"  # бухгалтер
    operator = "operator"  # устаревшее = sales


class Department(str, enum.Enum):
    sales = "sales"
    accounting = "accounting"
    digital = "digital"
    general = "general"


class ChannelKind(str, enum.Enum):
    telegram = "telegram"
    web = "web"
    email = "email"
    whatsapp = "whatsapp"
    max = "max"


class MessageRole(str, enum.Enum):
    user = "user"
    assistant = "assistant"
    system = "system"
    operator = "operator"
    tool = "tool"


class FollowupStatus(str, enum.Enum):
    scheduled = "scheduled"
    done = "done"
    cancelled = "cancelled"
    failed = "failed"


class HandoffStatus(str, enum.Enum):
    open = "open"
    claimed = "claimed"
    closed = "closed"


class DesktopTaskStatus(str, enum.Enum):
    queued = "queued"
    planning = "planning"
    running = "running"
    waiting_human = "waiting_human"
    done = "done"
    failed = "failed"
    cancelled = "cancelled"


class Organization(Base):
    __tablename__ = "desk_organizations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    slug: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(255))
    public_key: Mapped[str] = mapped_column(String(64), unique=True, default=public_key)
    dialog_limit: Mapped[int] = mapped_column(Integer, default=500)
    token_limit: Mapped[int] = mapped_column(Integer, default=5_000_000)
    dialogs_used: Mapped[int] = mapped_column(Integer, default=0)
    tokens_used: Mapped[int] = mapped_column(Integer, default=0)
    # llm / webhooks / integrations config (secrets masked in API responses)
    settings: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    memberships: Mapped[list[Membership]] = relationship(back_populates="org")
    agents: Mapped[list[Agent]] = relationship(back_populates="org")
    pipelines: Mapped[list[Pipeline]] = relationship(back_populates="org")


class User(Base):
    __tablename__ = "desk_users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(255), default="")
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    memberships: Mapped[list[Membership]] = relationship(back_populates="user")


class Membership(Base):
    __tablename__ = "desk_memberships"
    __table_args__ = (UniqueConstraint("org_id", "user_id", name="uq_membership"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("desk_users.id"), index=True)
    role: Mapped[MembershipRole] = mapped_column(
        Enum(MembershipRole, native_enum=False), default=MembershipRole.sales
    )
    # сфера работы сотрудника: sales / accounting / digital / general
    department: Mapped[str] = mapped_column(String(64), default=Department.sales.value)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    org: Mapped[Organization] = relationship(back_populates="memberships")
    user: Mapped[User] = relationship(back_populates="memberships")


class Agent(Base):
    __tablename__ = "desk_agents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    role_title: Mapped[str] = mapped_column(String(255), default="Менеджер по продажам")
    department: Mapped[str] = mapped_column(String(64), default=Department.sales.value, index=True)
    goal: Mapped[str] = mapped_column(Text, default="")
    tone: Mapped[str] = mapped_column(String(120), default="дружелюбный, деловой")
    system_prompt: Mapped[str] = mapped_column(Text, default="")
    qualification_schema: Mapped[dict] = mapped_column(JSON, default=dict)
    handoff_when: Mapped[str] = mapped_column(
        Text, default="Когда собраны все обязательные поля или клиент просит человека"
    )
    pipeline_id: Mapped[str | None] = mapped_column(ForeignKey("desk_pipelines.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # client = квалификация клиентов; internal = помощник для сотрудников сферы
    audience: Mapped[str] = mapped_column(String(32), default="client")
    model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    prompt_version: Mapped[str] = mapped_column(String(32), default="v1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    org: Mapped[Organization] = relationship(back_populates="agents")
    pipeline: Mapped[Pipeline | None] = relationship(back_populates="agents")


class Pipeline(Base):
    __tablename__ = "desk_pipelines"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    org: Mapped[Organization] = relationship(back_populates="pipelines")
    stages: Mapped[list[Stage]] = relationship(back_populates="pipeline", order_by="Stage.position")
    agents: Mapped[list[Agent]] = relationship(back_populates="pipeline")
    leads: Mapped[list[Lead]] = relationship(back_populates="pipeline")


class Stage(Base):
    __tablename__ = "desk_stages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    pipeline_id: Mapped[str] = mapped_column(ForeignKey("desk_pipelines.id"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    color: Mapped[str] = mapped_column(String(32), default="#6366f1")
    position: Mapped[int] = mapped_column(Integer, default=0)
    is_terminal: Mapped[bool] = mapped_column(Boolean, default=False)

    pipeline: Mapped[Pipeline] = relationship(back_populates="stages")
    leads: Mapped[list[Lead]] = relationship(back_populates="stage")


class Lead(Base):
    __tablename__ = "desk_leads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    pipeline_id: Mapped[str] = mapped_column(ForeignKey("desk_pipelines.id"), index=True)
    stage_id: Mapped[str] = mapped_column(ForeignKey("desk_stages.id"), index=True)
    owner_agent_id: Mapped[str | None] = mapped_column(ForeignKey("desk_agents.id"), nullable=True)
    conversation_id: Mapped[str | None] = mapped_column(
        ForeignKey("desk_conversations.id", use_alter=True, name="fk_desk_leads_conversation_id"),
        nullable=True,
    )
    contact_name: Mapped[str] = mapped_column(String(255), default="")
    contact_phone: Mapped[str] = mapped_column(String(64), default="")
    contact_email: Mapped[str] = mapped_column(String(255), default="")
    channel_kind: Mapped[str] = mapped_column(String(32), default="web")
    last_message_preview: Mapped[str] = mapped_column(String(500), default="")
    fields: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    pipeline: Mapped[Pipeline] = relationship(back_populates="leads")
    stage: Mapped[Stage] = relationship(back_populates="leads")


class Channel(Base):
    __tablename__ = "desk_channels"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    kind: Mapped[ChannelKind] = mapped_column(Enum(ChannelKind, native_enum=False))
    name: Mapped[str] = mapped_column(String(120))
    agent_id: Mapped[str | None] = mapped_column(ForeignKey("desk_agents.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Encrypted-at-rest in prod; plain JSON for MVP with secret fields
    config: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Conversation(Base):
    __tablename__ = "desk_conversations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    channel_id: Mapped[str | None] = mapped_column(ForeignKey("desk_channels.id"), nullable=True)
    agent_id: Mapped[str | None] = mapped_column(ForeignKey("desk_agents.id"), nullable=True)
    lead_id: Mapped[str | None] = mapped_column(
        ForeignKey("desk_leads.id", use_alter=True, name="fk_desk_conversations_lead_id"),
        nullable=True,
    )
    external_thread_id: Mapped[str] = mapped_column(String(255), default="", index=True)
    contact_name: Mapped[str] = mapped_column(String(255), default="")
    contact_phone: Mapped[str] = mapped_column(String(64), default="")
    contact_email: Mapped[str] = mapped_column(String(255), default="")
    channel_kind: Mapped[str] = mapped_column(String(32), default="web")
    agent_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    human_takeover: Mapped[bool] = mapped_column(Boolean, default=False)
    widget_token: Mapped[str] = mapped_column(String(64), default=secret_token, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    messages: Mapped[list[Message]] = relationship(back_populates="conversation", order_by="Message.created_at")


class Message(Base):
    __tablename__ = "desk_messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("desk_conversations.id"), index=True)
    role: Mapped[MessageRole] = mapped_column(Enum(MessageRole, native_enum=False))
    content: Mapped[str] = mapped_column(Text, default="")
    meta: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class KnowledgeSource(Base):
    __tablename__ = "desk_knowledge_sources"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    title: Mapped[str] = mapped_column(String(255))
    kind: Mapped[str] = mapped_column(String(32), default="text")  # text|url|pdf
    source_ref: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    chunks: Mapped[list[KnowledgeChunk]] = relationship(back_populates="source")


class KnowledgeChunk(Base):
    __tablename__ = "desk_knowledge_chunks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("desk_knowledge_sources.id"), index=True)
    content: Mapped[str] = mapped_column(Text)
    # Store embedding as JSON list for SQLite MVP; pgvector in prod
    embedding: Mapped[list | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    source: Mapped[KnowledgeSource] = relationship(back_populates="chunks")


class Followup(Base):
    __tablename__ = "desk_followups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("desk_conversations.id"), index=True)
    lead_id: Mapped[str | None] = mapped_column(ForeignKey("desk_leads.id"), nullable=True)
    run_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    message_hint: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[FollowupStatus] = mapped_column(Enum(FollowupStatus, native_enum=False), default=FollowupStatus.scheduled)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Handoff(Base):
    __tablename__ = "desk_handoffs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("desk_conversations.id"), index=True)
    lead_id: Mapped[str | None] = mapped_column(ForeignKey("desk_leads.id"), nullable=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[HandoffStatus] = mapped_column(Enum(HandoffStatus, native_enum=False), default=HandoffStatus.open)
    assigned_user_id: Mapped[str | None] = mapped_column(ForeignKey("desk_users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AgentRunLog(Base):
    __tablename__ = "desk_agent_run_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("desk_conversations.id"), index=True)
    agent_id: Mapped[str | None] = mapped_column(ForeignKey("desk_agents.id"), nullable=True)
    prompt_version: Mapped[str] = mapped_column(String(32), default="v1")
    model: Mapped[str] = mapped_column(String(120), default="")
    tools_used: Mapped[list] = mapped_column(JSON, default=list)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DesktopTask(Base):
    """Задача сотрудника → desktop-агент на его ПК."""

    __tablename__ = "desk_desktop_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("desk_users.id"), index=True)
    agent_id: Mapped[str | None] = mapped_column(ForeignKey("desk_agents.id"), nullable=True)
    department: Mapped[str] = mapped_column(String(64), default="general", index=True)
    title: Mapped[str] = mapped_column(String(255), default="")
    instruction: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(32), default=DesktopTaskStatus.queued.value, index=True)
    # что нужно от человека прямо сейчас (ЭЦП, пароль, подтверждение)
    human_prompt: Mapped[str] = mapped_column(Text, default="")
    human_response: Mapped[str] = mapped_column(Text, default="")
    result_summary: Mapped[str] = mapped_column(Text, default="")
    # план шагов от LLM: [{id, action, detail, needs_human?}]
    plan: Mapped[list] = mapped_column(JSON, default=list)
    current_step: Mapped[int] = mapped_column(Integer, default=0)
    machine_id: Mapped[str] = mapped_column(String(120), default="", index=True)
    last_screenshot_note: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    steps: Mapped[list["DesktopTaskStep"]] = relationship(
        back_populates="task", order_by="DesktopTaskStep.created_at"
    )


class DesktopAgentDevice(Base):
    """ПК сотрудника с установленным desktop-агентом (pairing + heartbeat)."""

    __tablename__ = "desk_desktop_agent_devices"
    __table_args__ = (UniqueConstraint("org_id", "user_id", "machine_id", name="uq_desktop_agent_device"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("desk_users.id"), index=True)
    machine_id: Mapped[str] = mapped_column(String(120), index=True)
    label: Mapped[str] = mapped_column(String(255), default="")
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DesktopAgentPairingCode(Base):
    __tablename__ = "desk_desktop_agent_pairing_codes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("desk_users.id"), index=True)
    code: Mapped[str] = mapped_column(String(16), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    bound_machine_id: Mapped[str] = mapped_column(String(120), default="")


class DesktopTaskStep(Base):
    __tablename__ = "desk_desktop_task_steps"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    task_id: Mapped[str] = mapped_column(ForeignKey("desk_desktop_tasks.id"), index=True)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    step_index: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(String(64), default="note")  # plan|action|observe|human|result|error
    title: Mapped[str] = mapped_column(String(255), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    task: Mapped[DesktopTask] = relationship(back_populates="steps")


class CrmRecord(Base):
    """Настройки CRM и выгрузки Saby. Сделки лежат в leads.fields."""

    __tablename__ = "desk_crm_records"
    __table_args__ = (UniqueConstraint("org_id", "bucket", "key", name="uq_crm_record"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    bucket: Mapped[str] = mapped_column(String(32))
    key: Mapped[str] = mapped_column(String(64))
    payload: Mapped[Any] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class CrmClient(Base):
    """Stable Desk CRM client identity; imported source fields live in JSON."""

    __tablename__ = "desk_crm_clients"
    __table_args__ = (UniqueConstraint("org_id", "id", name="uq_crm_clients_org_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    fields: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class CrmClientSource(Base):
    """Stable source identity plus the last accepted Saby version."""

    __tablename__ = "desk_crm_client_sources"
    __table_args__ = (
        UniqueConstraint("org_id", "source", "source_id", name="uq_crm_client_source"),
        ForeignKeyConstraint(["org_id", "client_id"], ["desk_crm_clients.org_id", "desk_crm_clients.id"]),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    client_id: Mapped[str] = mapped_column(String(36), index=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str] = mapped_column(String(255), nullable=False)
    accepted_fields: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)


class DeskThread(Base):
    """Диалог кабинета. Живёт в базе, а не только на открытой странице."""

    __tablename__ = "desk_threads"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(ForeignKey("desk_organizations.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("desk_users.id"), index=True)
    title: Mapped[str] = mapped_column(String(255), default="Новый диалог")
    messages: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
