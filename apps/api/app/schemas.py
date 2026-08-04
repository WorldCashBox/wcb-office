from datetime import datetime
from typing import Any

from pydantic import BaseModel, EmailStr, Field


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    role: str
    org_id: str
    modules: list[str]

    model_config = {"from_attributes": True}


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


class CounterpartyIn(BaseModel):
    name: str
    type: str = "partner"
    contacts: str = ""
    notes: str = ""


class CounterpartyOut(CounterpartyIn):
    id: str
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class ResourceIn(BaseModel):
    name: str
    type: str = "other"
    url: str = ""
    notes: str = ""
    is_ours: bool = False
    counterparty_id: str | None = None


class ResourceOut(ResourceIn):
    id: str
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class AccessIn(BaseModel):
    resource_id: str
    label: str
    login: str = ""
    secret: str = ""
    url: str = ""
    instructions: str = ""


class AccessOut(BaseModel):
    id: str
    resource_id: str
    label: str
    login: str
    url: str
    instructions: str
    has_secret: bool = False
    secret: str | None = None
    created_at: datetime | None = None


class AccessSecretOut(BaseModel):
    secret: str
