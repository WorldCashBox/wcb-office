import enum
from datetime import date, datetime
from decimal import Decimal
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class Feedback(Base):
    __tablename__ = "feedback"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), index=True)
    author_id: Mapped[str] = mapped_column(String(36))
    author_name: Mapped[str] = mapped_column(String(320))
    message: Mapped[str] = mapped_column(Text)
    page_url: Mapped[str] = mapped_column(String(2000))
    module: Mapped[str] = mapped_column(String(80))
    selection: Mapped[str] = mapped_column(Text, default="")
    screenshot: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="new")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserRole(str, enum.Enum):
    ADMIN = "admin"
    INTEGRATOR = "integrator"
    MANAGER = "manager"
    VIEWER = "viewer"


class CounterpartyType(str, enum.Enum):
    PARTNER = "partner"
    CONTRACTOR = "contractor"
    CLIENT = "client"
    OTHER = "other"


class ProjectKind(str, enum.Enum):
    SITE = "site"
    BITRIX = "bitrix"
    PARTNER = "partner"
    APP = "app"
    OTHER = "other"


class ProjectScope(str, enum.Enum):
    INTERNAL = "internal"
    CLIENT = "client"
    INFRA = "infra"
    PARTNER = "partner"


class ProjectStatus(str, enum.Enum):
    ACTIVE = "active"
    HANDOFF = "handoff"
    DONE = "done"
    PAUSED = "paused"


class ResourceType(str, enum.Enum):
    SITE = "site"
    BOT = "bot"
    HOSTING = "hosting"
    DOMAIN = "domain"
    PANEL = "panel"
    BITRIX = "bitrix"
    VPS = "vps"
    CHAT = "chat"
    MAIL = "mail"
    REPO = "repo"
    OTHER = "other"


class LinkRole(str, enum.Enum):
    HOSTED_AT = "hosted_at"
    REGISTERED_AT = "registered_at"
    USES = "uses"
    DNS_AT = "dns_at"
    ACCOUNT_OF = "account_of"
    CLIENT = "client"


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)  # display: «Фамилия Имя Отчество»
    last_name: Mapped[str] = mapped_column(String(100), default="")
    first_name: Mapped[str] = mapped_column(String(100), default="")
    middle_name: Mapped[str] = mapped_column(String(100), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    phone_ext: Mapped[str] = mapped_column(String(32), default="")
    role: Mapped[str] = mapped_column(String(50), default=UserRole.MANAGER.value)
    # Fail-closed: never invent wcb / full module set for a new row.
    org_id: Mapped[str] = mapped_column(String(100), default="")
    modules: Mapped[list] = mapped_column(JSONB, default=list)
    # External CRM ids for sync — not shown in UI
    bitrix_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    saby_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Counterparty(Base):
    __tablename__ = "counterparties"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    type: Mapped[str] = mapped_column(String(50), default=CounterpartyType.PARTNER.value)
    contacts: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    purpose: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    resources: Mapped[list["Resource"]] = relationship(back_populates="counterparty")
    links: Mapped[list["ResourceLink"]] = relationship(back_populates="counterparty")


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(String(50), default=ProjectKind.OTHER.value)
    scope: Mapped[str] = mapped_column(String(50), default=ProjectScope.INTERNAL.value)
    status: Mapped[str] = mapped_column(String(50), default=ProjectStatus.ACTIVE.value)
    summary: Mapped[str] = mapped_column(Text, default="")
    purpose: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    manager: Mapped[str] = mapped_column(String(255), default="")
    executor: Mapped[str] = mapped_column(String(255), default="")
    repo_url: Mapped[str] = mapped_column(String(500), default="")
    chat_url: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    resources: Mapped[list["Resource"]] = relationship(back_populates="project")
    board_links: Mapped[list["ProjectBoardLink"]] = relationship(back_populates="project")


class ProjectBoardLink(Base):
    """Soft M2M: KB project ↔ kanban board project (separate systems, independent names)."""

    __tablename__ = "project_board_links"
    __table_args__ = (
        UniqueConstraint("project_id", "board_project_id", name="uq_project_board_link"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), nullable=False, index=True)
    board_project_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    board_project_title: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped[Project] = relationship(back_populates="board_links")


class Resource(Base):
    __tablename__ = "resources"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    counterparty_id: Mapped[str | None] = mapped_column(ForeignKey("counterparties.id"), nullable=True)
    project_id: Mapped[str | None] = mapped_column(ForeignKey("projects.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    type: Mapped[str] = mapped_column(String(50), default=ResourceType.OTHER.value)
    url: Mapped[str] = mapped_column(String(500), default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    purpose: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    is_ours: Mapped[bool] = mapped_column(Boolean, default=False)
    stack_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    counterparty: Mapped[Counterparty | None] = relationship(back_populates="resources")
    project: Mapped[Project | None] = relationship(back_populates="resources")
    accesses: Mapped[list["Access"]] = relationship(back_populates="resource")
    links: Mapped[list["ResourceLink"]] = relationship(
        back_populates="resource",
        foreign_keys="ResourceLink.resource_id",
    )


class ResourceLink(Base):
    __tablename__ = "resource_links"
    __table_args__ = (
        UniqueConstraint(
            "resource_id",
            "role",
            "counterparty_id",
            "target_resource_id",
            name="uq_resource_link_edge",
        ),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    resource_id: Mapped[str] = mapped_column(ForeignKey("resources.id"), nullable=False)
    counterparty_id: Mapped[str | None] = mapped_column(ForeignKey("counterparties.id"), nullable=True)
    target_resource_id: Mapped[str | None] = mapped_column(ForeignKey("resources.id"), nullable=True)
    role: Mapped[str] = mapped_column(String(50), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    resource: Mapped[Resource] = relationship(
        back_populates="links",
        foreign_keys=[resource_id],
    )
    counterparty: Mapped[Counterparty | None] = relationship(back_populates="links")
    target_resource: Mapped[Resource | None] = relationship(foreign_keys=[target_resource_id])


class Access(Base):
    __tablename__ = "accesses"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    resource_id: Mapped[str] = mapped_column(ForeignKey("resources.id"), nullable=False)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    login: Mapped[str] = mapped_column(String(255), default="")
    secret_encrypted: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(500), default="")
    instructions: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    resource: Mapped[Resource] = relationship(back_populates="accesses")


class IntegrationSnapshot(Base):
    __tablename__ = "integration_snapshots"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    provider: Mapped[str] = mapped_column(String(50), unique=True, nullable=False)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class FinanceDayLog(Base):
    """Daily finance snapshot for monthly aggregation (Beget / Reg.ru / Cursor)."""

    __tablename__ = "finance_day_logs"
    __table_args__ = (UniqueConstraint("org_id", "day", name="uq_finance_day_logs_org_day"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    day: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    beget_balance: Mapped[float | None] = mapped_column(Float, nullable=True)
    beget_month: Mapped[float] = mapped_column(Float, default=0.0)
    regru_balance: Mapped[float | None] = mapped_column(Float, nullable=True)
    regru_unpaid: Mapped[float] = mapped_column(Float, default=0.0)
    cursor_month: Mapped[float] = mapped_column(Float, default=0.0)
    total_month: Mapped[float] = mapped_column(Float, default=0.0)
    source: Mapped[str] = mapped_column(String(50), default="refresh")
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class FinanceCursorPayment(Base):
    """Manual Cursor payment journal (fact). Plan lives in OrgSetting finance.cursor_plan."""

    __tablename__ = "finance_cursor_payments"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    paid_at: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    amount_rub: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    period_from: Mapped[date | None] = mapped_column(Date, nullable=True)
    period_to: Mapped[date | None] = mapped_column(Date, nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)


class ResourceTag(Base):
    __tablename__ = "resource_tags"

    resource_id: Mapped[str] = mapped_column(ForeignKey("resources.id"), primary_key=True)
    tag_id: Mapped[str] = mapped_column(ForeignKey("tags.id"), primary_key=True)


class StoredFile(Base):
    """Central blob metadata; polymorphic ownership via FileLink."""

    __tablename__ = "files"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_name: Mapped[str] = mapped_column(String(300), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(255), default="application/octet-stream")
    size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    # Owning org slug; existing blobs predate multi-tenant files and belong to wcb.
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", server_default="wcb", index=True)
    private_chat: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    uploaded_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    links: Mapped[list["FileLink"]] = relationship(back_populates="file")


class FileLink(Base):
    """Polymorphic attach: file ↔ KB entity (project / resource / counterparty)."""

    __tablename__ = "file_links"
    __table_args__ = (
        UniqueConstraint("file_id", "entity_type", "entity_id", name="uq_file_link_edge"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id"), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    entity_id: Mapped[str] = mapped_column(UUID(as_uuid=False), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    file: Mapped[StoredFile] = relationship(back_populates="links")


class Notification(Base):
    """In-app inbox row (web channel). Outbound channels recorded in deliveries."""

    __tablename__ = "notifications"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb")
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    priority: Mapped[str] = mapped_column(String(20), default="normal")
    source: Mapped[str | None] = mapped_column(String(100), nullable=True)
    tags: Mapped[list] = mapped_column(JSONB, default=list)
    channels: Mapped[list] = mapped_column(JSONB, default=lambda: ["web"])
    entity_namespace: Mapped[str | None] = mapped_column(String(100), nullable=True)
    entity_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    entity_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Local rows are an outbox once Notify owns the inbox: NULL = not delivered to Notify yet.
    forwarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    deliveries: Mapped[list["NotificationDelivery"]] = relationship(
        back_populates="notification",
        cascade="all, delete-orphan",
    )


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    notification_id: Mapped[str] = mapped_column(ForeignKey("notifications.id"), nullable=False)
    channel: Mapped[str] = mapped_column(String(50), nullable=False)
    status: Mapped[str] = mapped_column(String(50), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    notification: Mapped[Notification] = relationship(back_populates="deliveries")


class NotificationPreference(Base):
    """Per-user, per-organization notification settings (see services/notification_prefs)."""

    __tablename__ = "notification_preferences"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    prefs: Mapped[dict] = mapped_column(JSONB, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Conversation(Base):
    """Personal conversation, closed group, or organization department chat."""

    __tablename__ = "conversations"
    __table_args__ = (
        UniqueConstraint("org_id", "direct_key", name="uq_conversations_org_direct"),
        UniqueConstraint("org_id", "task_card_id", name="uq_conversations_org_task"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(20), default="direct")
    # One direct thread per pair within each organization.
    direct_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    task_card_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    title: Mapped[str | None] = mapped_column(String(100), nullable=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    department_id: Mapped[str | None] = mapped_column(
        ForeignKey("organization_departments.id"), nullable=True, unique=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_message_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    members: Mapped[list["ConversationMember"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan"
    )


class ConversationMember(Base):
    __tablename__ = "conversation_members"

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True, index=True)
    last_read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    organization_membership_id: Mapped[str | None] = mapped_column(
        ForeignKey("organization_memberships.id"), nullable=True
    )
    joined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    conversation: Mapped[Conversation] = relationship(back_populates="members")


class Message(Base):
    """kind: text | file | voice | task_event."""

    __tablename__ = "messages"
    __table_args__ = (Index("ix_messages_conversation_created", "conversation_id", "created_at"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False
    )
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(20), default="text")
    body: Mapped[str] = mapped_column(Text, default="")
    file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id"), nullable=True)
    entity_namespace: Mapped[str | None] = mapped_column(String(100), nullable=True)
    entity_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    entity_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    event_id: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    reply_to_id: Mapped[str | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)


class MessageRead(Base):
    """Individual read receipts originating outside a conversation view."""
    __tablename__ = "message_reads"

    message_id: Mapped[str] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    read_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class NotificationReadOutbox(Base):
    __tablename__ = "notification_read_outbox"
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    key: Mapped[str] = mapped_column(String(500), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrgSetting(Base):
    """Org-scoped key/value JSON settings (editable in Office UI)."""

    __tablename__ = "org_settings"
    __table_args__ = (UniqueConstraint("org_id", "key", name="uq_org_settings_org_key"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    key: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    value: Mapped[dict] = mapped_column(JSONB, default=dict)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)


class PartnerLeadEvent(Base):
    """Claim log for Bitrix partner leads (bot + UI history)."""

    __tablename__ = "partner_lead_events"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    external_id: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    city: Mapped[str] = mapped_column(String(255), default="")
    title: Mapped[str] = mapped_column(String(500), default="")
    company: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(50), nullable=False)  # matched|claimed|dry_run|skipped|error
    dry_run: Mapped[bool] = mapped_column(Boolean, default=False)
    deal_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    deal_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    detail: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class PlatformSite(Base):
    """Tenant-scoped platform site identity for WCB Sites CMS (module `sites`)."""

    __tablename__ = "platform_sites"
    __table_args__ = (
        UniqueConstraint("org_id", "site_key", name="uq_platform_sites_org_site_key"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    site_key: Mapped[str] = mapped_column(String(63), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    origins: Mapped[dict] = mapped_column(JSONB, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    registry_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class AuditEvent(Base):
    """Append-only action log (who / what / when). Do not update or delete rows."""

    __tablename__ = "audit_events"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    actor_id: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    entity_type: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
    entity_id: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    meta: Mapped[dict] = mapped_column(JSONB, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class MailingList(Base):
    __tablename__ = "mailing_lists"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    recipients: Mapped[list["MailingRecipient"]] = relationship(
        back_populates="mailing_list",
        cascade="all, delete-orphan",
    )
    campaigns: Mapped[list["MailingCampaign"]] = relationship(back_populates="mailing_list")


class MailingRecipient(Base):
    __tablename__ = "mailing_recipients"
    __table_args__ = (
        UniqueConstraint("list_id", "email", name="uq_mailing_recipient_list_email"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    list_id: Mapped[str] = mapped_column(ForeignKey("mailing_lists.id"), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), default="")
    tags: Mapped[list] = mapped_column(JSONB, default=list)
    source: Mapped[str] = mapped_column(String(50), default="csv")  # csv|bitrix|sbis|manual
    status: Mapped[str] = mapped_column(String(50), default="active")  # active|unsubscribed|bounced
    unsubscribe_token: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    unsubscribed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    mailing_list: Mapped["MailingList"] = relationship(back_populates="recipients")


class MailingCampaign(Base):
    __tablename__ = "mailing_campaigns"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    list_id: Mapped[str] = mapped_column(ForeignKey("mailing_lists.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    body_html: Mapped[str] = mapped_column(Text, default="")
    body_text: Mapped[str] = mapped_column(Text, default="")
    # draft|sending|sent|failed|cancelled
    status: Mapped[str] = mapped_column(String(50), default="draft", index=True)
    consent_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[str | None] = mapped_column(UUID(as_uuid=False), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    stats: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    mailing_list: Mapped["MailingList"] = relationship(back_populates="campaigns")
    logs: Mapped[list["MailingSendLog"]] = relationship(
        back_populates="campaign",
        cascade="all, delete-orphan",
    )


class MailingSendLog(Base):
    __tablename__ = "mailing_send_logs"
    __table_args__ = (
        UniqueConstraint("campaign_id", "email", name="uq_mailing_send_log_campaign_email"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    campaign_id: Mapped[str] = mapped_column(ForeignKey("mailing_campaigns.id"), nullable=False, index=True)
    recipient_id: Mapped[str | None] = mapped_column(ForeignKey("mailing_recipients.id"), nullable=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # pending|sent|error|skipped
    status: Mapped[str] = mapped_column(String(50), default="pending", index=True)
    error: Mapped[str] = mapped_column(Text, default="")
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    campaign: Mapped["MailingCampaign"] = relationship(back_populates="logs")


class Deal(Base):
    """Mini-CRM deals for demo / future sellable module."""

    __tablename__ = "deals"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), default="wcb", index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    client: Mapped[str] = mapped_column(String(255), default="")
    amount: Mapped[float] = mapped_column(Float, default=0.0)
    # new|talk|proposal|won|lost
    stage: Mapped[str] = mapped_column(String(50), default="new", index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# --- Control plane (Slice 1): additive tables, unused by request path yet ---


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[str | None] = mapped_column(String(100), unique=True, nullable=True)
    # active | suspended | pending_deletion | deleted
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active", index=True)
    deletion_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delete_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    entitlements_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class OrganizationMembership(Base):
    __tablename__ = "organization_memberships"
    __table_args__ = (
        Index(
            "uq_org_memberships_active_org_user",
            "organization_id",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organizations.id"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id"), nullable=False, index=True)
    # owner | admin | integrator | manager | viewer
    role: Mapped[str] = mapped_column(String(50), nullable=False, default="viewer")
    # invited | active | suspended | revoked
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="invited", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class OrganizationDepartment(Base):
    __tablename__ = "organization_departments"
    __table_args__ = (UniqueConstraint("organization_id", "name", name="uq_org_departments_name"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(ForeignKey("organizations.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)


class MembershipModuleGrant(Base):
    __tablename__ = "membership_module_grants"
    __table_args__ = (
        UniqueConstraint("membership_id", "module_key", name="uq_membership_module_grant"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    membership_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organization_memberships.id"), nullable=False, index=True
    )
    module_key: Mapped[str] = mapped_column(String(100), nullable=False)


class ExternalIdentity(Base):
    __tablename__ = "external_identities"
    __table_args__ = (
        UniqueConstraint("provider", "provider_subject", name="uq_external_identity_provider_subject"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id"), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(50), nullable=False)
    provider_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Capability(Base):
    __tablename__ = "capabilities"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    # module | feature | limit
    kind: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    meta: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Offering(Base):
    __tablename__ = "offerings"
    __table_args__ = (
        Index(
            "uq_offerings_one_default_signup",
            "is_default_signup",
            unique=True,
            postgresql_where=text("is_default_signup IS TRUE AND status = 'active'"),
        ),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # active | archived
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active", index=True)
    is_default_signup: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class OfferingItem(Base):
    __tablename__ = "offering_items"
    __table_args__ = (
        UniqueConstraint("offering_id", "capability_key", name="uq_offering_item_capability"),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    offering_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("offerings.id"), nullable=False, index=True
    )
    capability_key: Mapped[str] = mapped_column(
        String(100), ForeignKey("capabilities.key"), nullable=False, index=True
    )
    value_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class OrganizationSubscription(Base):
    __tablename__ = "organization_subscriptions"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organizations.id"), nullable=False, index=True
    )
    offering_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("offerings.id"), nullable=True, index=True
    )
    # active | grace | suspended | cancelled
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active", index=True)
    # signup | manual | billing
    source: Mapped[str] = mapped_column(String(50), nullable=False, default="manual")
    period_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    period_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class OrganizationEntitlement(Base):
    __tablename__ = "organization_entitlements"
    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "capability_key",
            "source",
            name="uq_org_entitlement_capability_source",
        ),
    )

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organizations.id"), nullable=False, index=True
    )
    capability_key: Mapped[str] = mapped_column(
        String(100), ForeignKey("capabilities.key"), nullable=False, index=True
    )
    value_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # offering | override | promotion
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    valid_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RateLimitBucket(Base):
    __tablename__ = "rate_limit_buckets"
    __table_args__ = (Index("ix_rate_limit_buckets_updated_at", "updated_at"),)

    key: Mapped[str] = mapped_column(String(255), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id"), nullable=False, index=True)
    organization_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organizations.id"), nullable=False, index=True
    )
    membership_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organization_memberships.id"), nullable=False, index=True
    )
    refresh_token_hash: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    # active | rotated | revoked | expired
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="active", index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoke_reason: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    # user_agent, ip, device labels — never raw secrets
    device_meta: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class McpCredential(Base):
    __tablename__ = "mcp_credentials"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    membership_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organization_memberships.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    scopes: Mapped[list[str]] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class McpOAuthClient(Base):
    __tablename__ = "mcp_oauth_clients"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(100))
    redirect_uris: Mapped[list[str]] = mapped_column(JSONB)


class McpOAuthRequest(Base):
    __tablename__ = "mcp_oauth_requests"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    client_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("mcp_oauth_clients.id", ondelete="CASCADE")
    )
    redirect_uri: Mapped[str] = mapped_column(String(2048))
    state: Mapped[str | None] = mapped_column(String(1024))
    challenge: Mapped[str] = mapped_column(String(43))
    requested_scopes: Mapped[list[str]] = mapped_column(JSONB)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    code_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    membership_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organization_memberships.id", ondelete="CASCADE")
    )
    granted_scopes: Mapped[list[str] | None] = mapped_column(JSONB)
    until_revoked: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)


class SignupRequest(Base):
    __tablename__ = "signup_requests"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    email_normalized: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    email_display: Mapped[str] = mapped_column(String(255), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    org_name: Mapped[str] = mapped_column(String(255), nullable=False)
    first_name: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    last_name: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    verification_token_hash: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(UUID(as_uuid=False), ForeignKey("users.id"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrganizationInvitation(Base):
    __tablename__ = "organization_invitations"

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    organization_id: Mapped[str] = mapped_column(
        UUID(as_uuid=False), ForeignKey("organizations.id"), nullable=False, index=True
    )
    email_normalized: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    # owner | admin | integrator | manager | viewer
    role: Mapped[str] = mapped_column(String(50), nullable=False, default="viewer")
    token_hash: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    inviter_user_id: Mapped[str | None] = mapped_column(
        UUID(as_uuid=False), ForeignKey("users.id"), nullable=True, index=True
    )
    # pending | accepted | revoked | expired
    status: Mapped[str] = mapped_column(String(50), nullable=False, default="pending", index=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InfraEvent(Base):
    """Server monitoring fact (wcb-alert). `event_id` is the idempotency key."""

    __tablename__ = "infra_events"
    __table_args__ = (Index("ix_infra_events_host_ts", "host", "event_ts"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    event_id: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    host: Mapped[str] = mapped_column(String(100), nullable=False)
    level: Mapped[str] = mapped_column(String(10), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    host_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    hint: Mapped[str | None] = mapped_column(String(500), nullable=True)
    event_ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class InfraSnapshot(Base):
    """wcb-watch report.json: latest per host plus bounded history."""

    __tablename__ = "infra_snapshots"
    __table_args__ = (Index("ix_infra_snapshots_host_received", "host", "received_at"),)

    id: Mapped[str] = mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))
    host: Mapped[str] = mapped_column(String(100), nullable=False)
    worst: Mapped[str] = mapped_column(String(10), nullable=False, default="ok")
    reported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    report: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


# --- Clients module (CRM for managers) ---


def _uuid_pk() -> Mapped[str]:
    return mapped_column(UUID(as_uuid=False), primary_key=True, default=lambda: str(uuid4()))


class Client(Base):
    """Legal entity or sole proprietor. `custom` holds values of client_field_defs."""

    __tablename__ = "clients"
    __table_args__ = (
        Index("ix_clients_org_inn", "org_id", "inn"),
        Index(
            "uq_clients_org_source_external",
            "org_id",
            "source",
            "external_id",
            unique=True,
            postgresql_where=text("external_id IS NOT NULL"),
            sqlite_where=text("external_id IS NOT NULL"),
        ),
    )

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # legal | ip
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="legal")
    inn: Mapped[str] = mapped_column(String(12), nullable=False, default="")
    # lead | active | paused | lost
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active", index=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    parent_client_id: Mapped[str | None] = mapped_column(ForeignKey("clients.id"), nullable=True)
    # manual | sbis | bitrix
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    custom: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientContact(Base):
    __tablename__ = "client_contacts"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    position: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientContactChannel(Base):
    """Contact, channel and external id (for future telephony and messengers)."""

    __tablename__ = "client_contact_channels"

    id: Mapped[str] = _uuid_pk()
    contact_id: Mapped[str] = mapped_column(ForeignKey("client_contacts.id"), nullable=False, index=True)
    # phone | email | whatsapp | telegram | max | other
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    value: Mapped[str] = mapped_column(String(255), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)


class ClientDeal(Base):
    """Deal or product sold to a client. Separate from the legacy `deals` mini-CRM."""

    __tablename__ = "client_deals"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    product: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    # new_product | renewal
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="new_product")
    amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    # open | won | lost
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="open", index=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientInteraction(Base):
    """Unified timeline: events from any source (manual, system, later telephony and messengers)."""

    __tablename__ = "client_interactions"
    __table_args__ = (
        Index(
            "uq_client_interactions_source_external",
            "org_id",
            "source",
            "external_id",
            unique=True,
            postgresql_where=text("external_id IS NOT NULL"),
            sqlite_where=text("external_id IS NOT NULL"),
        ),
    )

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    # note | call | message | email | meeting | system
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="note")
    source: Mapped[str] = mapped_column(String(30), nullable=False, default="manual")
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    contact_id: Mapped[str | None] = mapped_column(ForeignKey("client_contacts.id"), nullable=True)
    channel_id: Mapped[str | None] = mapped_column(ForeignKey("client_contact_channels.id"), nullable=True)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("org_id", "id", name="uq_products_org_id"),
        UniqueConstraint("org_id", "source_site", "source_id", name="uq_products_source"),
        CheckConstraint("(source_site IS NULL) = (source_id IS NULL)", name="ck_products_source_pair"),
        Index("uq_products_local_code", "org_id", text("lower(code)"), unique=True,
              postgresql_where=text("source_site IS NULL AND archived_at IS NULL"),
              sqlite_where=text("source_site IS NULL AND archived_at IS NULL")),
        Index("ix_products_org_name", "org_id", "name", "id"),
        Index("uq_products_local_sbis", "org_id", "sbis_id", unique=True,
              postgresql_where=text("source_site IS NULL AND archived_at IS NULL"),
              sqlite_where=text("source_site IS NULL AND archived_at IS NULL")),
        CheckConstraint("price >= 0 AND stock >= 0", name="ck_products_nonnegative"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    org_id: Mapped[str] = mapped_column(String(100), nullable=False)
    source_site: Mapped[str | None] = mapped_column(String(128))
    source_id: Mapped[str | None] = mapped_column(String(36))
    source_revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    price: Mapped[Decimal | None] = mapped_column(Numeric(16, 2))
    stock: Mapped[Decimal | None] = mapped_column(Numeric(16, 3))
    specifications: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'"))
    exchange_mode: Mapped[str] = mapped_column(String(16), default="off", server_default="off")
    code: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(300), nullable=False)
    sbis_id: Mapped[str | None] = mapped_column(String(128))
    variant: Mapped[str | None] = mapped_column(String(120))
    image_url: Mapped[str | None] = mapped_column(String(2048))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    @property
    def local_revision(self) -> int | None:
        return self.source_revision if self.source_site is None else None


class ProductPlacement(Base):
    __tablename__ = "product_placements"
    __table_args__ = (
        ForeignKeyConstraint(["org_id", "product_id"], ["products.org_id", "products.id"]),
        ForeignKeyConstraint(["org_id", "site_key"], ["platform_sites.org_id", "platform_sites.site_key"]),
        UniqueConstraint("org_id", "site_key", "entry_id", name="uq_placement_entry"),
        UniqueConstraint("org_id", "site_key", "card_key", name="uq_placement_key"),
    )
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    site_key: Mapped[str] = mapped_column(String(63), primary_key=True)
    product_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    card_key: Mapped[str] = mapped_column(String(128))
    entry_id: Mapped[str] = mapped_column(String(36))
    site_revision: Mapped[str] = mapped_column(String(36))
    office_revision: Mapped[int] = mapped_column(Integer)


class ClientBranch(Base):
    """Филиал / торговая точка клиента."""

    __tablename__ = "client_branches"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    address: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientEquipment(Base):
    __tablename__ = "client_equipment"
    __table_args__ = (
        ForeignKeyConstraint(
            ["org_id", "product_id"], ["products.org_id", "products.id"],
            name="fk_client_equipment_product",
        ),
    )

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    branch_id: Mapped[str | None] = mapped_column(ForeignKey("client_branches.id"), nullable=True, index=True)
    product_id: Mapped[str | None] = mapped_column(String(36), index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    model: Mapped[str] = mapped_column(String(255), nullable=False, default="")
    serial_number: Mapped[str] = mapped_column(String(100), nullable=False, default="", index=True)
    # in_use | repair | decommissioned
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="in_use")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientFieldDef(Base):
    __tablename__ = "client_field_defs"
    __table_args__ = (UniqueConstraint("org_id", "key", name="uq_client_field_defs_org_key"),)

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    # text | number | date | bool | select
    type: Mapped[str] = mapped_column(String(20), nullable=False, default="text")
    section: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    options: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    engineer_visible: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ClientAccessGrant(Base):
    __tablename__ = "client_access_grants"
    __table_args__ = (UniqueConstraint("client_id", "user_id", name="uq_client_access_grant"),)

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(ForeignKey("clients.id"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    # read | write
    level: Mapped[str] = mapped_column(String(10), nullable=False, default="read")
    granted_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ClientSavedView(Base):
    __tablename__ = "client_saved_views"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    filters: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ClientMaintenancePlan(Base):
    __tablename__ = "client_maintenance_plans"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    client_id: Mapped[str | None] = mapped_column(ForeignKey("clients.id"), nullable=True, index=True)
    equipment_id: Mapped[str | None] = mapped_column(ForeignKey("client_equipment.id"), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    next_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    interval_months: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    anchor_day: Mapped[int] = mapped_column(Integer, nullable=False)
    prepare_days: Mapped[int] = mapped_column(Integer, nullable=False, default=3)
    responsible_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    checklist: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    auto_tasks: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    department: Mapped[str | None] = mapped_column(String(30), nullable=True)
    automation_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    automation_error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    task_options: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=text("'{}'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ClientMaintenanceCompletion(Base):
    __tablename__ = "client_maintenance_completions"
    __table_args__ = (UniqueConstraint("plan_id", "scheduled_date", name="uq_maintenance_completion_date"),)

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    plan_id: Mapped[str] = mapped_column(ForeignKey("client_maintenance_plans.id"), nullable=False, index=True)
    scheduled_date: Mapped[date] = mapped_column(Date, nullable=False)
    completed_date: Mapped[date] = mapped_column(Date, nullable=False)
    recorded_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ClientMaintenanceIssue(Base):
    """Durable outbox + receipt, one per scheduled occurrence."""
    __tablename__ = "client_maintenance_issues"
    __table_args__ = (UniqueConstraint("plan_id", "scheduled_date", name="uq_maintenance_issue_date"),)
    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    plan_id: Mapped[str] = mapped_column(ForeignKey("client_maintenance_plans.id"), nullable=False, index=True)
    scheduled_date: Mapped[date] = mapped_column(Date, nullable=False)
    # pending | issued | done; failures keep their state and retry the same frozen payload.
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    task_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    task_state: Mapped[str | None] = mapped_column(String(30), nullable=True)
    error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    notices: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringSkill(Base):
    """Подтверждённый навык инженера. К доскам других отделов не относится."""

    __tablename__ = "engineering_skills"
    __table_args__ = (UniqueConstraint("org_id", "user_id", "skill", name="uq_engineering_skill"),)

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    skill: Mapped[str] = mapped_column(String(32), nullable=False)
    accredited: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringChecklist(Base):
    __tablename__ = "engineering_checklists"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    client_in_office: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    items: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringJob(Base):
    """Надстройка инженерной задачи. card_id — карточка доски инженерного отдела, не разработки."""

    __tablename__ = "engineering_jobs"
    __table_args__ = (
        UniqueConstraint("org_id", "card_id", name="uq_engineering_job_card"),
        Index(
            "uq_engineering_job_saby",
            "org_id",
            "saby_id",
            unique=True,
            postgresql_where=text("saby_id IS NOT NULL"),
        ),
    )

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    card_id: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    client_in_office: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pool")
    assignee_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    waiting_comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    waiting_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completion_comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    recommendations: Mapped[str] = mapped_column(Text, nullable=False, default="")
    amount: Mapped[float] = mapped_column(Float, nullable=False, default=0)
    kpi: Mapped[float] = mapped_column(Float, nullable=False, default=0)
    checklist: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    time_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    saby_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    saby_inn: Mapped[str] = mapped_column(String(12), nullable=False, default="")
    saby_title: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    client_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    delivery_note: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    parent_job_id: Mapped[str | None] = mapped_column(ForeignKey("engineering_jobs.id", ondelete="SET NULL"), nullable=True, index=True)
    priority: Mapped[str] = mapped_column(String(16), nullable=False, default="normal")
    object_name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    address: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    client_name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    skip_invoice: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    source_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringComment(Base):
    __tablename__ = "engineering_comments"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("engineering_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringSpecLine(Base):
    __tablename__ = "engineering_spec_lines"

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("engineering_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    unit: Mapped[str] = mapped_column(String(40), nullable=False, default="шт")
    qty: Mapped[float] = mapped_column(Float, nullable=False, default=1)
    note: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class EngineeringFns(Base):
    __tablename__ = "engineering_fns"
    __table_args__ = (UniqueConstraint("org_id", name="uq_engineering_fns_org"),)

    id: Mapped[str] = _uuid_pk()
    org_id: Mapped[str] = mapped_column(String(100), nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    detail: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Inquiry(Base):
    """Organization-owned request. The source identifies the channel, never a remote record."""
    __tablename__ = "inquiries"
    __table_args__ = (
        UniqueConstraint("org_id", "source", "external_id", name="uq_inquiry_delivery"),
        Index("ix_inquiry_recent", "org_id", "created_at", "source", "id"),
        CheckConstraint("status IN ('new','working','done','spam')", name="ck_inquiry_status"),
    )
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    source: Mapped[str] = mapped_column(String(70), primary_key=True)
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    payload: Mapped[dict] = mapped_column(JSONB)
    external_id: Mapped[str | None] = mapped_column(String(36))
    status: Mapped[str] = mapped_column(String(12))
    client_id: Mapped[str | None] = mapped_column(String(36))
    product_id: Mapped[str | None] = mapped_column(String(36))
    task_id: Mapped[str | None] = mapped_column(String(100))
    department: Mapped[str | None] = mapped_column(String(32))
    revision: Mapped[int] = mapped_column(Integer, default=1)
    __mapper_args__ = {"version_id_col": revision}


class BotProfile(Base):
    __tablename__ = "bot_profiles"
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    site: Mapped[str] = mapped_column(String(63), primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    welcome: Mapped[str] = mapped_column(Text)
    history_enabled: Mapped[bool] = mapped_column(Boolean)
    version: Mapped[int] = mapped_column(Integer)
    __mapper_args__ = {"version_id_col": version, "version_id_generator": False}


class BotTurn(Base):
    __tablename__ = "bot_turns"
    __table_args__ = (Index("ix_bot_history","org_id","site","conversation_id","created_at"),)
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    site: Mapped[str] = mapped_column(String(63), primary_key=True)
    external_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(String(36))
    message: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),server_default=func.now())


class BotPolicy(Base):
    __tablename__ = "bot_policies"
    org_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    site: Mapped[str] = mapped_column(String(63), primary_key=True)
    config: Mapped[dict] = mapped_column(JSONB)
    version: Mapped[int] = mapped_column(Integer)
    __mapper_args__ = {"version_id_col": version, "version_id_generator": False}
