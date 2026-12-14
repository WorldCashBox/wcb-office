from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field, field_validator


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    org_id: str
    org_slug: str
    user_id: str
    email: str
    full_name: str
    role: str
    department: str = "sales"


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    full_name: str = ""
    org_name: str
    org_slug: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9-]+$")


class LoginIn(BaseModel):
    email: EmailStr
    password: str
    org_slug: str | None = None


class OrgOut(BaseModel):
    id: str
    slug: str
    name: str
    public_key: str
    dialog_limit: int
    token_limit: int
    dialogs_used: int
    tokens_used: int
    settings: dict[str, Any] = Field(default_factory=dict)

    model_config = {"from_attributes": True}


class AgentIn(BaseModel):
    name: str
    role_title: str = "Менеджер по продажам"
    department: str = "sales"
    audience: str = "client"
    goal: str = ""
    tone: str = "дружелюбный, деловой"
    system_prompt: str = ""
    qualification_schema: dict[str, Any] = Field(default_factory=dict)
    handoff_when: str = "Когда собраны все обязательные поля или клиент просит человека"
    pipeline_id: str | None = None
    is_active: bool = True
    model: str | None = None


class AgentOut(AgentIn):
    id: str
    org_id: str
    prompt_version: str
    created_at: datetime

    model_config = {"from_attributes": True}


class WorkspaceAskIn(BaseModel):
    message: str
    department: str | None = None
    agent_id: str | None = None
    history: list[dict[str, str]] = Field(default_factory=list)


class WorkspaceAskOut(BaseModel):
    reply: str
    agent_id: str
    agent_name: str
    department: str


class StageOut(BaseModel):
    id: str
    name: str
    color: str
    position: int
    is_terminal: bool

    model_config = {"from_attributes": True}


class PipelineOut(BaseModel):
    id: str
    name: str
    is_default: bool
    stages: list[StageOut] = []

    model_config = {"from_attributes": True}


class LeadOut(BaseModel):
    id: str
    pipeline_id: str
    stage_id: str
    owner_agent_id: str | None
    conversation_id: str | None
    contact_name: str
    contact_phone: str
    contact_email: str
    channel_kind: str
    last_message_preview: str
    fields: dict[str, Any]
    created_at: datetime
    updated_at: datetime
    waiting: bool = False

    model_config = {"from_attributes": True}


class LeadMoveIn(BaseModel):
    stage_id: str


class ChannelIn(BaseModel):
    kind: str
    name: str
    agent_id: str | None = None
    is_active: bool = True
    config: dict[str, Any] = Field(default_factory=dict)


class ChannelOut(BaseModel):
    id: str
    kind: str
    name: str
    agent_id: str | None
    is_active: bool
    config: dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    meta: dict[str, Any]
    created_at: datetime

    model_config = {"from_attributes": True}


class ConversationOut(BaseModel):
    id: str
    channel_kind: str
    contact_name: str
    contact_phone: str
    contact_email: str
    agent_id: str | None
    agent_name: str | None = None
    lead_id: str | None
    agent_paused: bool
    human_takeover: bool
    updated_at: datetime
    last_message: str | None = None

    model_config = {"from_attributes": True}


class ConversationLeadOut(BaseModel):
    id: str
    stage_id: str | None = None
    contact_name: str = ""
    contact_phone: str = ""
    contact_email: str = ""
    fields: dict[str, Any] = Field(default_factory=dict)
    last_message_preview: str = ""


class ConversationDetailOut(ConversationOut):
    messages: list[MessageOut] = []
    lead: ConversationLeadOut | None = None


class OperatorMessageIn(BaseModel):
    content: str


class TakeoverIn(BaseModel):
    human_takeover: bool
    pause_agent: bool | None = None


class KnowledgeIn(BaseModel):
    title: str
    kind: str = "text"
    source_ref: str = ""
    content: str


class KnowledgeOut(BaseModel):
    id: str
    title: str
    kind: str
    source_ref: str
    chunk_count: int = 0
    created_at: datetime


class WidgetStartIn(BaseModel):
    public_key: str
    name: str = ""
    email: str = ""
    phone: str = ""


class WidgetStartOut(BaseModel):
    conversation_id: str
    widget_token: str


class WidgetMessageIn(BaseModel):
    content: str


class HandoffOut(BaseModel):
    id: str
    conversation_id: str
    lead_id: str | None
    summary: str
    status: str
    assigned_user_id: str | None
    created_at: datetime

    model_config = {"from_attributes": True}

    @field_validator("summary", mode="before")
    @classmethod
    def _decode_summary(cls, v: Any) -> str:
        from app.desk.services.text_utils import decode_maybe_escaped

        fixed = decode_maybe_escaped(v or "")
        if isinstance(fixed, (dict, list)):
            return json.dumps(fixed, ensure_ascii=False)
        return str(fixed)


class FollowupIn(BaseModel):
    conversation_id: str
    run_at: datetime
    message_hint: str = ""
    lead_id: str | None = None


class FollowupOut(BaseModel):
    id: str
    conversation_id: str
    lead_id: str | None
    run_at: datetime
    message_hint: str
    status: str

    model_config = {"from_attributes": True}


class BoardOut(BaseModel):
    pipeline: PipelineOut
    leads: list[LeadOut]


class DesktopTaskIn(BaseModel):
    title: str
    instruction: str
    department: str = "sales"
    agent_id: str | None = None


class DesktopTaskStepOut(BaseModel):
    id: str
    step_index: int
    kind: str
    title: str
    detail: str
    payload: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime

    model_config = {"from_attributes": True}


class DesktopTaskOut(BaseModel):
    id: str
    title: str
    instruction: str
    department: str
    agent_id: str | None
    status: str
    human_prompt: str
    human_response: str
    result_summary: str
    plan: list[Any] = Field(default_factory=list)
    current_step: int
    machine_id: str
    error: str
    created_by_user_id: str
    created_at: datetime
    updated_at: datetime
    steps: list[DesktopTaskStepOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class DesktopHumanIn(BaseModel):
    response: str = "Готово"


class DesktopAgentClaimIn(BaseModel):
    machine_id: str


class DesktopAgentActionIn(BaseModel):
    machine_id: str
    kind: str = "action"  # action|observe|error|done
    title: str = ""
    detail: str = ""
    screenshot_note: str = ""
    needs_human: bool = False
    human_prompt: str = ""
    mark_done: bool = False
    failed: bool = False
    error: str = ""
    next_action: dict[str, Any] | None = None


class DesktopAgentAdviseIn(BaseModel):
    machine_id: str
    screenshot_note: str = ""
    screen_width: int = 0
    screen_height: int = 0
    # JPEG base64 без data: prefix (сжатый скрин для vision)
    screenshot_jpeg_b64: str = ""


class DesktopGesture(BaseModel):
    action: str
    detail: str = ""
    x: int | None = None
    y: int | None = None
    text: str | None = None
    keys: str | None = None
    wait_ms: int = 200


class DesktopAgentDeviceOut(BaseModel):
    machine_id: str
    label: str = ""
    last_seen_at: datetime
    online: bool = False


class DesktopAgentStatusOut(BaseModel):
    devices: list[DesktopAgentDeviceOut] = Field(default_factory=list)
    local_health_port: int = 39217


class DesktopAgentPairingStartOut(BaseModel):
    code: str
    expires_at: datetime


class DesktopAgentPairingCompleteIn(BaseModel):
    code: str
    machine_id: str
    label: str = ""


class DesktopAgentPairingCompleteOut(BaseModel):
    access_token: str
    refresh_token: str
    org_id: str
    email: str


class DesktopAgentRefreshIn(BaseModel):
    refresh_token: str


class DesktopAgentHeartbeatIn(BaseModel):
    machine_id: str
    label: str = ""


class DesktopAgentAdviseOut(BaseModel):
    action: str  # click|type|hotkey|wait|wait_human|done|fail|open|focus
    detail: str = ""
    x: int | None = None
    y: int | None = None
    text: str | None = None
    keys: str | None = None
    wait_ms: int = 200
    needs_human: bool = False
    human_prompt: str = ""
    mark_done: bool = False
    failed: bool = False
    error: str = ""
    truncated: bool = False
    actions: list[DesktopGesture] = []