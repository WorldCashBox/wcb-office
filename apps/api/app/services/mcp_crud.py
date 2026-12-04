"""MCP operations that reuse the Clients and Tasks card workflows."""

import hashlib
import json
from datetime import UTC, date, datetime
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import AuditEvent, Client, FileLink, StoredFile, User
from app.routers import clients
from app.routers.files import TASK_ENTITY_TYPES
from app.services import audit
from app.services.clients import access as clients_access
from app.services.mcp_tools import (
    TaskItem, LinkedTask, call_tasks, task_url,
)

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
TaskTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
CardId = Annotated[str, StringConstraints(min_length=1, max_length=100)]
RequestId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Department = Literal["development", "engineering", "managers", "marketing"]


class Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ClientId(Args):
    client_id: UUID


class ClientCreate(Args):
    request_id: RequestId
    name: Name
    kind: Literal["legal", "ip"] = "legal"
    inn: str = Field(default="", max_length=12)
    status: clients.Status = "active"
    owner_id: UUID | None = None
    parent_client_id: UUID | None = None
    custom: dict = Field(default_factory=dict)


class ClientChanges(Args):
    name: Name | None = None
    kind: Literal["legal", "ip"] | None = None
    inn: str | None = Field(default=None, max_length=12)
    status: clients.Status | None = None
    owner_id: UUID | None = None
    parent_client_id: UUID | None = None
    custom: dict | None = None


class ClientUpdate(ClientId):
    changes: ClientChanges


class ClientRecord(BaseModel):
    id: str
    name: str
    kind: str
    inn: str
    status: str
    owner_id: str | None
    parent_client_id: str | None
    custom: dict
    url: str


class DeletedRecord(BaseModel):
    id: str
    deleted: Literal[True] = True


def _client_result(fields: dict) -> ClientRecord:
    return ClientRecord(**fields, url=f"{settings.issuer}/clients/{fields['id']}")


async def get_client(db: AsyncSession, user: User, args: ClientId) -> ClientRecord:
    access = await clients_access.load_access(db, user)
    client = await clients_access.get_client(db, access, str(args.client_id))
    defs = await clients._active_defs(db, access.org_id)
    return _client_result(clients._client_out(client, defs, {}))


async def create_client(db: AsyncSession, user: User, args: ClientCreate) -> ClientRecord:
    access = await clients_access.load_access(db, user)
    fields = args.model_dump(mode="json", exclude={"request_id"})
    try:
        payload = clients.ClientIn.model_validate(fields)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False, include_context=False, include_input=False)[0]["msg"]) from None
    client_id = str(uuid5(NAMESPACE_URL, json.dumps([access.org_id, user.id, args.request_id])))
    fingerprint = hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()

    # Serialize retries for the same employee until the client and audit event commit together.
    await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
    if await db.get(Client, client_id) is not None:
        event = await db.scalar(select(AuditEvent).where(
            AuditEvent.entity_id == client_id, AuditEvent.org_id == access.org_id,
            AuditEvent.actor_id == user.id, AuditEvent.action == "clients.create",
        ))
        if not event or (event.meta or {}).get("mcp_request_fingerprint") != fingerprint:
            raise HTTPException(409, "request_id уже использован для другого запроса")
        return await get_client(db, user, ClientId(client_id=UUID(client_id)))

    result = await clients.create_client_record(
        payload, user, access, db, client_id=client_id, request_fingerprint=fingerprint
    )
    return _client_result(result)


async def update_client(db: AsyncSession, user: User, args: ClientUpdate) -> ClientRecord:
    access = await clients_access.load_access(db, user)
    changes = args.changes.model_dump(mode="json", exclude_unset=True)
    if not changes:
        raise HTTPException(422, "Передайте хотя бы одно изменение")
    result = await clients.update_client_record(
        str(args.client_id), clients.ClientPatch.model_validate(changes), user, access, db
    )
    return _client_result(result)


async def delete_client(db: AsyncSession, user: User, args: ClientId) -> DeletedRecord:
    client_id = str(args.client_id)
    access = await clients_access.load_access(db, user)
    await clients.delete_client_record(client_id, user, access, db)
    return DeletedRecord(id=client_id)


class TaskId(Args):
    task_id: CardId


class TaskFields(Args):
    description: str | None = Field(default=None, max_length=20_000)
    due_date: date | None = None
    estimate_min: int | None = Field(default=None, ge=1, le=175_200)
    priority: int | None = Field(default=None, ge=1, le=5)


class TaskCreate(TaskFields):
    request_id: RequestId
    title: TaskTitle
    department: Department | None = None
    column_id: CardId | None = None
    client_id: UUID | None = None


class TaskChanges(TaskFields):
    title: TaskTitle | None = None
    column_id: CardId | None = None
    due_date_reason: str | None = Field(default=None, max_length=2000)
    client_id: UUID | None = None


class TaskUpdate(TaskId):
    changes: TaskChanges


class TaskRecord(TaskItem):
    description: str | None
    column_id: str
    priority: int
    estimate_min: int | None
    client_id: str | None


class LinkedTaskRecord(LinkedTask, TaskRecord):
    pass


class BoardColumn(BaseModel):
    id: str
    title: str


class TaskBoard(BaseModel):
    department: Department
    columns: list[BoardColumn]


class TaskBoards(BaseModel):
    items: list[TaskBoard]


class TaskSearch(Args):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    limit: int = Field(default=20, ge=1, le=50)
    offset: int = Field(default=0, ge=0, le=2_147_483_647)


class TaskSearchResult(BaseModel):
    items: list[LinkedTask]
    next_offset: int | None


async def task_boards(db: AsyncSession, user: User, args: Args) -> TaskBoards:
    return await call_tasks(db, user, "boards", {}, TaskBoards)


async def search_tasks(db: AsyncSession, user: User, args: TaskSearch) -> TaskSearchResult:
    result = await call_tasks(db, user, "search", args.model_dump(), TaskSearchResultRaw)
    return TaskSearchResult(
        items=[LinkedTask(**row.model_dump(), url=task_url(row)) for row in result.items],
        next_offset=result.next_offset,
    )


class TaskSearchResultRaw(BaseModel):
    items: list[TaskItem]
    next_offset: int | None


async def _linked_task(db: AsyncSession, user: User, task: TaskRecord) -> LinkedTaskRecord:
    if task.client_id:
        from app.services.mcp_access import available_scopes

        try:
            client_id = str(UUID(task.client_id))
        except ValueError:
            client_id = None
        if client_id and "clients:read" in await available_scopes(db, user):
            access = await clients_access.load_access(db, user)
            task.client_id = await db.scalar(select(Client.id).where(access.clause(), Client.id == client_id))
        else:
            task.client_id = None
    return LinkedTaskRecord(**task.model_dump(), url=task_url(task))


async def get_task(db: AsyncSession, user: User, args: TaskId) -> LinkedTaskRecord:
    task = await call_tasks(db, user, "get", args.model_dump(), TaskRecord)
    return await _linked_task(db, user, task)


async def _verify_client(db: AsyncSession, user: User, client_id: str | None) -> None:
    if client_id:
        access = await clients_access.load_access(db, user)
        await clients_access.get_client(db, access, client_id)


async def create_task(db: AsyncSession, user: User, args: TaskCreate) -> LinkedTaskRecord:
    fields = args.model_dump(mode="json", exclude_none=True, exclude={"request_id"})
    fields["task_id"] = str(uuid5(NAMESPACE_URL, json.dumps([user.org_id, user.id, args.request_id])))
    await _verify_client(db, user, fields.get("client_id"))
    task = await call_tasks(db, user, "create", fields, TaskRecord)
    return await _linked_task(db, user, task)


async def update_task(db: AsyncSession, user: User, args: TaskUpdate) -> LinkedTaskRecord:
    changes = args.changes.model_dump(mode="json", exclude_unset=True)
    if not changes:
        raise HTTPException(422, "Передайте хотя бы одно изменение")
    for field in ("title", "column_id", "priority", "due_date_reason"):
        if field in changes and changes[field] is None:
            raise HTTPException(422, f"{field} не может быть null")
    await _verify_client(db, user, changes.get("client_id"))
    task = await call_tasks(db, user, "update", {"task_id": args.task_id, "changes": changes}, TaskRecord)
    return await _linked_task(db, user, task)


async def delete_task(db: AsyncSession, user: User, args: TaskId) -> DeletedRecord:
    result = await call_tasks(db, user, "delete", args.model_dump(), DeletedRecord)
    try:
        task_id = str(UUID(result.id))
    except ValueError:
        # Older Tasks card IDs predate the Office attachment links, which require a UUID.
        return result
    links = (await db.scalars(
        select(FileLink).join(StoredFile).where(
            FileLink.entity_type.in_(TASK_ENTITY_TYPES), FileLink.entity_id == task_id,
            FileLink.deleted_at.is_(None), StoredFile.org_id == user.org_id, StoredFile.private_chat.is_(False),
        )
    )).all()
    for link in links:
        link.deleted_at = datetime.now(UTC)
        await audit.record(
            db, actor=user, action="file.unlink", entity_type="file_link", entity_id=link.id,
            meta={"file_id": link.file_id, "link_entity_type": link.entity_type, "link_entity_id": task_id},
        )
    return result
