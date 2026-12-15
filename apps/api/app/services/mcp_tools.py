"""Search and the authenticated Office-to-Tasks boundary for MCP."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal, TypeVar
from urllib.parse import urlencode
from uuid import UUID

import httpx
from fastapi import HTTPException
from jose import jwt
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import Client, User
from app.routers.workspaces import tasks_workspace_role
from app.security import ALGORITHM
from app.services.clients import access as clients_access


class PageArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    limit: int = Field(default=20, ge=1, le=50, strict=True)
    offset: int = Field(default=0, ge=0, le=2_147_483_647, strict=True)


class SearchClientsArgs(PageArgs):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class ClientTasksArgs(PageArgs):
    client_id: UUID


class ClientItem(BaseModel):
    id: str
    name: str
    inn: str | None
    url: str


class ClientSearchResult(BaseModel):
    items: list[ClientItem]
    next_offset: int | None


class Assignee(BaseModel):
    id: str
    name: str


class TaskItem(BaseModel):
    assignees: list[Assignee] | None = None
    id: str
    title: str
    status: str
    due_date: str | None
    department: Literal["development", "engineering", "managers", "marketing"]


class TaskPage(BaseModel):
    items: list[TaskItem]
    next_offset: int | None


class LinkedTask(TaskItem):
    url: str


class ClientTasksResult(BaseModel):
    client_id: str
    items: list[LinkedTask]
    next_offset: int | None


async def search_clients(db: AsyncSession, user: User, args: SearchClientsArgs) -> ClientSearchResult:
    access = await clients_access.load_access(db, user)
    rows = (
        await db.execute(
            select(Client.id, Client.name, Client.inn)
            .where(
                access.clause(),
                or_(
                    func.lower(Client.name).contains(args.query.lower(), autoescape=True),
                    Client.inn.startswith(args.query, autoescape=True),
                ),
            )
            .order_by(Client.name, Client.id)
            .limit(args.limit + 1)
            .offset(args.offset)
        )
    ).all()
    return ClientSearchResult(
        items=[
            ClientItem(id=row.id, name=row.name, inn=row.inn, url=f"{settings.issuer}/clients/{row.id}")
            for row in rows[:args.limit]
        ],
        next_offset=args.offset + args.limit if len(rows) > args.limit else None,
    )


def _tasks_ticket(user: User, client_id: str, workspace_role: str | None) -> str:
    return _sign_tasks_ticket(user, "mcp_client_tasks", workspace_role, {"client_id": client_id})


def _sign_tasks_ticket(user: User, token_type: str, workspace_role: str | None, claims: dict) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "type": token_type,
            "iss": "office-mcp",
            "aud": "tasks-mcp",
            "sub": user.id,
            "org_id": user.org_id,
            "workspace_role": workspace_role,
            **claims,
            "iat": now,
            "exp": now + timedelta(seconds=30),
        },
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )


Result = TypeVar("Result", bound=BaseModel)


def task_url(task: TaskItem) -> str:
    return f"{settings.issuer}/tasks?{urlencode({'card': task.id, 'department': task.department})}"


async def call_tasks(
    db: AsyncSession, user: User, operation: str, payload: dict, result_type: type[Result],
) -> Result:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    role = await tasks_workspace_role(db, user)
    ticket = _sign_tasks_ticket(user, "mcp_task_operation", role, {
        "operation": operation,
        "body_sha256": hashlib.sha256(body).hexdigest(),
        "name": user.name,
        "email": user.email,
        "role": user.role,
    })
    try:
        async with httpx.AsyncClient(timeout=10.0, trust_env=False) as http:
            response = await http.post(
                settings.tasks_api_url.rstrip("/") + "/api/internal/mcp/tasks",
                content=body,
                headers={"Authorization": f"Bearer {ticket}", "Content-Type": "application/json"},
            )
        if response.status_code in {400, 403, 404, 409, 422}:
            detail = response.json().get("error")
            raise HTTPException(response.status_code, detail if isinstance(detail, str) else "Проверьте параметры задачи")
        response.raise_for_status()
        return result_type.model_validate_json(response.content)
    except (httpx.HTTPError, ValueError, AttributeError):
        raise HTTPException(503, "Сервис «Задачи» временно недоступен") from None


async def list_client_tasks(db: AsyncSession, user: User, args: ClientTasksArgs) -> ClientTasksResult:
    access = await clients_access.load_access(db, user)
    client = await clients_access.get_client(db, access, str(args.client_id))
    workspace_role = await tasks_workspace_role(db, user)
    ticket = _tasks_ticket(user, client.id, workspace_role)
    try:
        async with httpx.AsyncClient(timeout=5.0, trust_env=False) as http:
            response = await http.get(
                settings.tasks_api_url.rstrip("/") + "/api/internal/mcp/client-tasks",
                params={"limit": args.limit, "offset": args.offset},
                headers={"Authorization": f"Bearer {ticket}"},
            )
        response.raise_for_status()
        page = TaskPage.model_validate_json(response.content)
    except (httpx.HTTPError, ValidationError):
        raise HTTPException(503, "Сервис «Задачи» временно недоступен") from None

    return ClientTasksResult(
        client_id=client.id,
        items=[
            LinkedTask(
                **item.model_dump(),
                url=task_url(item),
            )
            for item in page.items
        ],
        next_offset=page.next_offset,
    )
