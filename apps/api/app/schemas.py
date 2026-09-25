from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field, model_validator


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    last_name: str = ""
    first_name: str = ""
    middle_name: str = ""
    phone: str = ""
    phone_ext: str = ""
    role: str
    org_id: str
    modules: list[str]

    model_config = {"from_attributes": True}


class MeUpdateIn(BaseModel):
    """Self-service profile: contacts and/or password. Role/modules/email are admin-only."""

    last_name: str | None = Field(default=None, max_length=100)
    first_name: str | None = Field(default=None, max_length=100)
    middle_name: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=64)
    phone_ext: str | None = Field(default=None, max_length=32)
    current_password: str | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)

    @model_validator(mode="after")
    def password_needs_current(self) -> "MeUpdateIn":
        if self.password is not None and not self.current_password:
            raise ValueError("current_password is required to set a new password")
        return self

    @model_validator(mode="after")
    def fio_needs_first_name(self) -> "MeUpdateIn":
        fio_touched = (
            self.last_name is not None or self.first_name is not None or self.middle_name is not None
        )
        if fio_touched and self.first_name is not None and not self.first_name.strip():
            raise ValueError("Имя не может быть пустым")
        return self


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class ModuleOut(BaseModel):
    id: str
    name: str
    sku: str
    base_url: str
    menu_path: str
    description: str = ""


class PublicConfig(BaseModel):
    iss: str
    cookie_domain: str
    audiences: list[str]
    access_cookie: str
    refresh_cookie: str
    demo_mode: bool = False
    signup_enabled: bool = False
    signup_available: bool = False


class CounterpartyIn(BaseModel):
    name: str
    type: str = "partner"
    contacts: str = ""
    summary: str = ""
    purpose: str = ""
    notes: str = ""


class CounterpartyOut(CounterpartyIn):
    id: str
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class ProjectIn(BaseModel):
    name: str
    kind: str = "other"
    scope: str = "internal"
    status: str = "active"
    summary: str = ""
    purpose: str = ""
    notes: str = ""
    manager: str = ""
    executor: str = ""
    repo_url: str = ""
    chat_url: str = ""


class ProjectOut(ProjectIn):
    id: str
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class ResourceIn(BaseModel):
    name: str
    type: str = "other"
    url: str = ""
    summary: str = ""
    purpose: str = ""
    notes: str = ""
    is_ours: bool = False
    counterparty_id: str | None = None
    project_id: str | None = None
    stack_order: int = 0


class ResourceOut(ResourceIn):
    id: str
    created_at: datetime | None = None
    project_name: str | None = None
    counterparty_name: str | None = None
    outbound_links: list["ResourceLinkOut"] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class ResourceLinkIn(BaseModel):
    role: str
    counterparty_id: str | None = None
    target_resource_id: str | None = None

    @model_validator(mode="after")
    def exactly_one_target(self) -> "ResourceLinkIn":
        has_cp = bool(self.counterparty_id)
        has_res = bool(self.target_resource_id)
        if has_cp == has_res:
            raise ValueError("Укажите ровно одно: counterparty_id или target_resource_id")
        return self


class ResourceLinkOut(BaseModel):
    id: str
    resource_id: str
    role: str
    counterparty_id: str | None = None
    target_resource_id: str | None = None
    resource_name: str | None = None
    resource_type: str | None = None
    resource_url: str | None = None
    project_id: str | None = None
    project_name: str | None = None
    counterparty_name: str | None = None
    target_resource_name: str | None = None
    created_at: datetime | None = None


class LinkedByRole(BaseModel):
    role: str
    items: list[ResourceLinkOut]


class AccessOut(BaseModel):
    id: str
    resource_id: str
    label: str
    login: str
    url: str
    instructions: str
    has_secret: bool = False
    secret: str | None = None
    resource_name: str | None = None
    created_at: datetime | None = None


class CounterpartyDetailOut(CounterpartyOut):
    owned_resources: list[ResourceOut] = Field(default_factory=list)
    links_by_role: list[LinkedByRole] = Field(default_factory=list)
    projects: list[ProjectOut] = Field(default_factory=list)
    accesses: list[AccessOut] = Field(default_factory=list)
    live: dict[str, Any] | None = None
    unmatched: list[dict[str, Any]] = Field(default_factory=list)


class BoardProjectLinkOut(BaseModel):
    id: str
    title: str


class KbProjectLinkOut(BaseModel):
    id: str
    name: str


class BoardProjectLinkIn(BaseModel):
    id: str
    title: str = ""


class KbProjectLinkIn(BaseModel):
    id: str
    name: str = ""


class BoardLinksPutIn(BaseModel):
    items: list[BoardProjectLinkIn] = Field(default_factory=list)


class KbLinksPutIn(BaseModel):
    items: list[KbProjectLinkIn] = Field(default_factory=list)
    board_title: str = ""


class ProjectDetailOut(ProjectOut):
    resources: list[ResourceOut] = Field(default_factory=list)
    counterparties: list[CounterpartyOut] = Field(default_factory=list)
    links: list[ResourceLinkOut] = Field(default_factory=list)
    board_links: list[BoardProjectLinkOut] = Field(default_factory=list)


class GraphNodeOut(BaseModel):
    id: str
    kind: str  # project | resource | counterparty | board_project
    label: str
    type: str = ""
    href: str
    project_id: str | None = None
    summary: str = ""


class GraphEdgeOut(BaseModel):
    id: str
    source: str
    target: str
    role: str
    label: str


class GraphOut(BaseModel):
    nodes: list[GraphNodeOut] = Field(default_factory=list)
    edges: list[GraphEdgeOut] = Field(default_factory=list)


class AccessIn(BaseModel):
    resource_id: str
    label: str
    login: str = ""
    secret: str = ""
    url: str = ""
    instructions: str = ""


class AccessUpdateIn(BaseModel):
    label: str
    login: str = ""
    secret: str | None = None  # None = не менять
    url: str = ""
    instructions: str = ""


class AccessSecretOut(BaseModel):
    secret: str


class IntegrationSnapshotOut(BaseModel):
    provider: str
    fetched_at: datetime | None = None
    payload: dict[str, Any] = Field(default_factory=dict)
    error: str = ""

    model_config = {"from_attributes": True}


class YandexProblemOut(BaseModel):
    code: str
    severity: str
    updated: str | None = None


class YandexWebmasterOut(BaseModel):
    url: str
    site_url: str = ""
    verified: bool
    indexed: int | None = None
    excluded: int | None = None
    sqi: int | None = None
    problems: list[YandexProblemOut] = Field(default_factory=list)


class YandexMetrikaDayOut(BaseModel):
    date: str
    visits: int
    users: int
    pageviews: int
    bounce_rate: float | None = None


class YandexMetrikaOut(BaseModel):
    counter_id: int
    counter_name: str
    visits: int
    users: int
    pageviews: int
    bounce_rate: float | None = None
    daily: list[YandexMetrikaDayOut] = Field(default_factory=list)


class YandexSiteOut(BaseModel):
    key: str
    label: str
    domain: str
    webmaster: YandexWebmasterOut | None = None
    metrika: YandexMetrikaOut | None = None
    error: str | None = None


class YandexSiteListItem(BaseModel):
    key: str
    label: str
    domain: str


class YandexOverviewOut(BaseModel):
    days: int
    sites: list[YandexSiteOut]


class NotificationOut(BaseModel):
    id: str
    title: str | None = None
    body: str
    priority: str = "normal"
    source: str | None = None
    tags: list[str] = Field(default_factory=list)
    channels: list[str] = Field(default_factory=lambda: ["web"])
    entity_namespace: str | None = None
    entity_type: str | None = None
    entity_id: str | None = None
    entity_url: str | None = None
    created_at: datetime | None = None
    read_at: datetime | None = None
    unread: bool = True


class NotificationUnreadOut(BaseModel):
    count: int


class NotificationCreateIn(BaseModel):
    body: str
    title: str | None = None
    priority: str = "normal"
    source: str | None = None
    tags: list[str] = Field(default_factory=list)
    channels: list[str] = Field(default_factory=lambda: ["web"])
    user_id: str | None = None  # default: current user
    entity_namespace: str | None = None
    entity_type: str | None = None
    entity_id: str | None = None
    entity_url: str | None = None
    idempotency_key: str | None = None


class NotificationMarkAllOut(BaseModel):
    marked: int


class AuditEventOut(BaseModel):
    id: str
    org_id: str
    actor_id: str | None = None
    actor_name: str | None = None
    actor_email: str | None = None
    action: str
    entity_type: str | None = None
    entity_id: str | None = None
    meta: dict[str, Any] = Field(default_factory=dict)
    ip: str | None = None
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class FileOut(BaseModel):
    """Attached file DTO (no on-disk stored_name)."""

    id: str
    link_id: str
    original_name: str
    mime_type: str
    size: int
    sha256: str = ""
    entity_type: str
    entity_id: str
    uploaded_by: str | None = None
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class FileLinkCreate(BaseModel):
    entity_type: str
    entity_id: str


class PlatformSiteCreate(BaseModel):
    site_key: str = Field(min_length=1, max_length=63)
    name: str = Field(min_length=1, max_length=255)
    origins: dict[str, str]
    active: bool = True


class PlatformSitePatch(BaseModel):
    base_registry_version: int = Field(ge=1)
    name: str | None = Field(default=None, min_length=1, max_length=255)
    origins: dict[str, str] | None = None
    active: bool | None = None


class PlatformSiteOut(BaseModel):
    id: str
    org_id: str
    site_key: str
    name: str
    origins: dict[str, str]
    active: bool
    registry_version: int
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}
