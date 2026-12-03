"""Office group and department rooms, scoped to active organization membership."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID
from urllib.parse import quote

import httpx

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.database import get_db
from app.dependencies import get_current_user, require_modules, require_org_slug
from app.models import (
    Conversation, ConversationMember, Message, Notification, Organization,
    OrganizationDepartment, OrganizationMembership, User,
)
from app.roles import is_org_admin_membership
from app.routers import messages as chat
from app.services import files_storage as storage
from app.services import notify_client
from app.services import notify_outbox
from app.services import notifications as notif_svc
from app.config import settings
from app.security import access_cookie_name

router = APIRouter(prefix="/messages", tags=["messages"])
MAX_GROUP_MEMBERS = 100


class TitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=100)


class MembersIn(BaseModel):
    user_ids: list[UUID] = Field(max_length=MAX_GROUP_MEMBERS)


class GroupIn(TitleIn, MembersIn):
    pass


class ReceiptIn(BaseModel):
    through: UUID


class RoomOut(BaseModel):
    id: str
    kind: str
    title: str
    member_count: int
    can_manage: bool
    unread: int = 0
    last_message: chat.LastMessageOut | None = None
    task_card_id: str | None = None


class MemberOut(BaseModel):
    user_id: str
    name: str
    is_owner: bool


class DepartmentOut(BaseModel):
    id: str
    title: str
    user_ids: list[str]


def _title(payload: TitleIn) -> str:
    title = payload.title.strip()
    if not title:
        raise HTTPException(400, "Введите название")
    return title


def _memberships(org_id: str):
    return (
        select(OrganizationMembership)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .join(User, User.id == OrganizationMembership.user_id)
        .where(Organization.slug == org_id, Organization.status == "active",
               OrganizationMembership.status == "active", User.deleted_at.is_(None))
    )


async def _actor(db: AsyncSession, user: User, *, admin: bool = False) -> OrganizationMembership:
    membership = await db.scalar(_memberships(require_org_slug(user)).where(
        OrganizationMembership.user_id == user.id,
    ))
    if membership is None or (admin and not is_org_admin_membership(membership.role)):
        raise HTTPException(403, "Недостаточно прав")
    return membership


async def _invitees(db: AsyncSession, org_id: str, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = (await db.scalars(_memberships(org_id).where(OrganizationMembership.user_id.in_(ids)))).all()
    memberships = {row.user_id: row.id for row in rows}
    if memberships.keys() != ids:
        raise HTTPException(404, "Сотрудник не найден")
    return memberships


def _room_clock(room: Conversation) -> datetime:
    now = datetime.now(UTC)
    last = room.last_message_at
    if last is not None:
        if last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        now = max(now, last + timedelta(microseconds=1))
    return now


def _member(user_id: str, membership_id: str, joined_at: datetime) -> ConversationMember:
    return ConversationMember(user_id=user_id, organization_membership_id=membership_id, joined_at=joined_at)


async def task_access(request: Request, db: AsyncSession, user: User, card_id: str) -> dict:
    from app.routers.workspaces import tasks_workspace_token
    try:
        await require_modules("board")(user)
    except HTTPException:
        raise HTTPException(404, "Chat unavailable") from None
    auth = request.headers.get("authorization") or ""
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.cookies.get(access_cookie_name())
    if not token:
        raise HTTPException(401, "Authentication required")
    context, _ = await tasks_workspace_token(db, user)
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(
                f"{settings.tasks_api_url.rstrip('/')}/api/cards/{quote(card_id, safe='')}/message-room",
                headers={"authorization": f"Bearer {token}", "x-workspace-context": context},
            )
    except httpx.HTTPError:
        raise HTTPException(503, "Task access unavailable") from None
    if response.status_code in (401, 403, 404):
        raise HTTPException(404, "Chat unavailable")
    if response.status_code != 200:
        raise HTTPException(503, "Task access unavailable")
    data = response.json()
    if not isinstance(data, dict) or not isinstance(data.get("recipients"), list):
        raise HTTPException(503, "Task access unavailable")
    return data


async def _task_recipient_can_read(db: AsyncSession, user: User, org_id: str, access: dict) -> bool:
    from app.roles import legacy_role_from_membership
    from app.routers.workspaces import current_workspace
    from app.services.entitlements.materialize import entitled_module_keys, modules_for_membership
    from app.session_context import project_device_context

    organization = await db.scalar(select(Organization).where(Organization.slug == org_id, Organization.status == "active"))
    if organization is None:
        return False
    membership = await db.scalar(select(OrganizationMembership).where(
        OrganizationMembership.organization_id == organization.id,
        OrganizationMembership.user_id == user.id, OrganizationMembership.status == "active",
    ))
    if membership is None:
        return False
    modules = await modules_for_membership(
        db, entitled=await entitled_module_keys(db, organization.id), slug=org_id,
        membership=membership, prev_modules=user.modules if user.org_id == org_id else [],
    )
    role = legacy_role_from_membership(membership.role)
    project_device_context(user, org_slug=org_id, role=role, modules=modules)
    if "board" not in modules:
        return False
    policy = await current_workspace(db, user)
    workspace_role = policy.active_role or ("administrator" if role == "admin" else None)
    department = {"developer": "development", "engineer": "engineering", "manager": "managers",
                  "marketer": "marketing"}.get(workspace_role, "development")
    return workspace_role in ("administrator", "leader") or department in (
        access.get("board_department"), access.get("origin_department"),
    )


async def _room(db: AsyncSession, user: User, room_id: UUID, *, request: Request, lock: bool = False):
    task = await db.scalar(select(Conversation).where(
        Conversation.id == str(room_id), Conversation.org_id == require_org_slug(user),
        Conversation.task_card_id.is_not(None),
    ))
    if task is not None:
        data = await task_access(request, db, user, task.task_card_id)
        await _actor(db, user)
        task = await chat._task_room(db, require_org_slug(user), task.task_card_id,
                                    data.get("title") or task.title or "Task", user.id, user.id)
        member = await db.get(ConversationMember, {"conversation_id": task.id, "user_id": user.id})
        member.joined_at = chat.EPOCH
        await db.commit()
    condition = (Conversation.id == str(room_id), Conversation.org_id == require_org_slug(user),
                 Conversation.kind.in_(chat.ROOM_KINDS))
    allowed = and_(ConversationMember.user_id == user.id, chat._room_member_active())
    if lock:
        # Serialize membership changes and message timestamps per room. The following
        # SELECT rechecks access after waiting for a concurrent writer.
        room = await db.scalar(select(Conversation).join(ConversationMember).where(
            *condition, allowed,
        ).with_for_update(of=Conversation))
        if room is None:
            raise HTTPException(404, "Чат недоступен")
    row = (await db.execute(
        select(Conversation, ConversationMember).join(ConversationMember).where(*condition, allowed)
    )).one_or_none()
    if row is None:
        raise HTTPException(404, "Чат недоступен")
    return row


async def _roster(db: AsyncSession, room: Conversation) -> list[MemberOut]:
    rows = (await db.execute(
        select(User.id, User.name).join(ConversationMember, ConversationMember.user_id == User.id)
        .join(Conversation, Conversation.id == ConversationMember.conversation_id)
        .where(Conversation.id == room.id, chat._room_member_active())
        .order_by(ConversationMember.joined_at, User.id)
    )).all()
    return [MemberOut(user_id=uid, name=name, is_owner=uid == room.owner_id) for uid, name in rows]


async def _replace_members(db: AsyncSession, room: Conversation, memberships: dict[str, str]) -> None:
    rows = (await db.scalars(select(ConversationMember).where(
        ConversationMember.conversation_id == room.id,
    ))).all()
    current = {row.user_id: row for row in rows}
    joined = _room_clock(room)
    for uid, row in current.items():
        if uid not in memberships:
            await db.delete(row)
        elif row.organization_membership_id != memberships[uid]:
            row.organization_membership_id = memberships[uid]
            row.joined_at = joined
            row.last_read_at = None
    for uid, membership_id in memberships.items():
        if uid not in current:
            member = _member(uid, membership_id, joined)
            member.conversation_id = room.id
            db.add(member)
    await db.flush()


@router.get("/task-room/{card_id}")
async def task_room(card_id: str, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    data = await task_access(request, db, user, card_id)
    await _actor(db, user)
    room = await chat._task_room(db, require_org_slug(user), card_id, data.get("title") or "Task", user.id, user.id)
    member = await db.get(ConversationMember, {"conversation_id": room.id, "user_id": user.id})
    member.joined_at = chat.EPOCH
    await db.commit()
    return {"id": room.id}


@router.get("/rooms", response_model=list[RoomOut])
async def list_rooms(request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    scoped_messages = and_(Message.conversation_id == Conversation.id,
                           Message.created_at >= ConversationMember.joined_at)
    last_id = (select(Message.id).where(scoped_messages)
               .order_by(Message.created_at.desc(), Message.id.desc()).limit(1)
               .correlate(Conversation, ConversationMember).scalar_subquery())
    unread = (select(func.count()).select_from(Message).where(scoped_messages, chat._unread_clause(user.id))
              .correlate(Conversation, ConversationMember).scalar_subquery())
    participant = aliased(ConversationMember)
    member_count = (select(func.count()).select_from(participant)
                    .where(participant.conversation_id == Conversation.id, chat._room_member_active(participant))
                    .correlate(Conversation).scalar_subquery())
    rows = (await db.execute(
        select(Conversation, Message, unread, member_count)
        .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
        .outerjoin(Message, Message.id == last_id)
        .where(Conversation.org_id == require_org_slug(user), Conversation.kind.in_(chat.ROOM_KINDS),
               ConversationMember.user_id == user.id, chat._room_member_active())
        .order_by(Message.created_at.desc().nulls_last(), func.lower(Conversation.title), Conversation.id)
    )).all()
    visible_rows = []
    tasks_unavailable = False
    for row in rows:
        room, msg, unread_count, count = row
        if room.task_card_id is not None:
            if tasks_unavailable:
                continue
            try:
                access = await task_access(request, db, user, room.task_card_id)
            except HTTPException as exc:
                if exc.status_code == 404:
                    continue
                if exc.status_code == 503:
                    tasks_unavailable = True
                    continue
                raise
            emails = {email.strip().lower() for email in access["recipients"] if isinstance(email, str)}
            if user.email.strip().lower() not in emails:
                unread_count = 0
            row = (room, msg, unread_count, count)
        visible_rows.append(row)
    return [
        RoomOut(
            id=room.id, kind=room.kind, title=room.title or "", member_count=count,
            can_manage=room.kind == "group" and room.task_card_id is None and room.owner_id == user.id, unread=unread_count,
            task_card_id=room.task_card_id,
            last_message=chat.LastMessageOut(
                kind=msg.kind, preview=chat._preview(msg.kind, msg.body), created_at=msg.created_at
            ) if msg else None,
        )
        for room, msg, unread_count, count in visible_rows
    ]


@router.post("/groups", response_model=RoomOut, status_code=201)
async def create_group(payload: GroupIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    owner = await _actor(db, user)
    title = _title(payload)
    peers = {str(uid) for uid in payload.user_ids} - {user.id}
    if not peers:
        raise HTTPException(400, "Выберите хотя бы одного коллегу")
    org = require_org_slug(user)
    memberships = await _invitees(db, org, peers)
    memberships[user.id] = owner.id
    now = datetime.now(UTC)
    room = Conversation(org_id=org, kind="group", title=title, owner_id=user.id)
    room.members = [_member(uid, membership_id, now) for uid, membership_id in memberships.items()]
    db.add(room)
    await db.commit()
    return RoomOut(id=room.id, kind="group", title=title, member_count=len(memberships), can_manage=True)


@router.put("/groups/{room_id}/members", response_model=list[MemberOut])
async def set_group_members(
    room_id: UUID, payload: MembersIn, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    room, me = await _room(db, user, room_id, request=request, lock=True)
    if room.kind != "group" or room.task_card_id is not None or room.owner_id != user.id:
        raise HTTPException(403, "Состав может изменить только создатель группы")
    ids = {str(uid) for uid in payload.user_ids} - {user.id}
    memberships = await _invitees(db, room.org_id, ids)
    memberships[user.id] = me.organization_membership_id
    await _replace_members(db, room, memberships)
    members = await _roster(db, room)
    await db.commit()
    return members


@router.delete("/groups/{room_id}/membership", status_code=204)
async def leave_group(room_id: UUID, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    room, me = await _room(db, user, room_id, request=request, lock=True)
    if room.kind != "group":
        raise HTTPException(403, "Состав чата отдела задаётся в разделе «Люди»")
    if room.task_card_id is not None:
        raise HTTPException(403, "Доступ к переписке определяется доступом к задаче")
    await db.delete(me)
    await db.flush()
    if room.owner_id == user.id:
        remaining = await _roster(db, room)
        room.owner_id = remaining[0].user_id if remaining else None
    await db.commit()


@router.get("/rooms/{room_id}/members", response_model=list[MemberOut])
async def room_members(room_id: UUID, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    room, _ = await _room(db, user, room_id, request=request)
    return await _roster(db, room)


async def _visible_message(db: AsyncSession, room: Conversation, member: ConversationMember, message_id: UUID):
    msg = await db.scalar(select(Message).where(
        Message.id == str(message_id), Message.conversation_id == room.id, Message.created_at >= member.joined_at,
    ))
    if msg is None:
        raise HTTPException(400, "Сообщение недоступно в этом чате")
    return msg


@router.get("/rooms/{room_id}", response_model=chat.ThreadOut)
async def read_room(
    room_id: UUID, request: Request, after: UUID | None = None, before: UUID | None = None,
    limit: int = Query(50, ge=1, le=200), user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    room, member = await _room(db, user, room_id, request=request)
    query = select(Message).where(Message.conversation_id == room.id, Message.created_at >= member.joined_at)
    if after is not None and before is not None:
        raise HTTPException(400, "Укажите один курсор")
    if after is not None:
        cursor = await _visible_message(db, room, member, after)
        query = query.where(
            or_(
                Message.created_at > cursor.created_at,
                and_(Message.edited_at.is_not(None), Message.edited_at > cursor.created_at),
            )
        ).order_by(Message.created_at.asc())
    else:
        if before is not None:
            cursor = await _visible_message(db, room, member, before)
            query = query.where(Message.created_at < cursor.created_at)
        query = query.order_by(Message.created_at.desc())
    rows = list((await db.scalars(query.limit(limit))).all())
    if after is None:
        rows.reverse()
    return chat.ThreadOut(conversation_id=room.id, messages=await chat._message_out(db, rows, user.id))


@router.post("/rooms/{room_id}/read", response_model=chat.UnreadOut)
async def read_through(
    room_id: UUID, payload: ReceiptIn, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    room, member = await _room(db, user, room_id, request=request, lock=True)
    msg = await _visible_message(db, room, member, payload.through)
    await db.execute(update(ConversationMember).where(
        ConversationMember.conversation_id == room.id, ConversationMember.user_id == user.id,
        or_(ConversationMember.last_read_at.is_(None), ConversationMember.last_read_at < msg.created_at),
    ).values(last_read_at=msg.created_at))
    event_ids = (await db.scalars(select(Message.event_id).where(
        Message.conversation_id == room.id, Message.kind == "task_event",
        Message.author_id != user.id, Message.created_at >= member.joined_at,
        Message.created_at <= msg.created_at, Message.event_id.is_not(None),
    ))).all()
    # Event ids are recipient-specific; never mark another user's event as read.
    suffix = ":" + user.email.strip().lower()
    keys = [f"task-event:{event_id}" for event_id in event_ids if event_id.endswith(suffix)]
    if keys:
        await db.execute(update(Notification).where(
            Notification.org_id == room.org_id, Notification.user_id == user.id,
            Notification.idempotency_key.in_(keys), Notification.read_at.is_(None),
        ).values(read_at=datetime.now(UTC)))
        if settings.notify_inbox and notify_client.configured():
            path = notify_client.user_path(room.org_id, user.email, "/notifications/read-task-events")
            for offset in range(0, len(keys), 200):
                try:
                    await notify_client.request("POST", path, {"keys": keys[offset:offset + 200]})
                except Exception:  # noqa: BLE001 — preserve the local receipt
                    await notify_outbox.queue_receipts(db, room.org_id, user.id, "task", keys[offset:offset + 200])
    message_ids = (await db.scalars(select(Message.id).where(
        Message.conversation_id == room.id, Message.author_id != user.id,
        Message.kind.in_(("text", "file", "voice")), Message.created_at >= member.joined_at,
        Message.created_at <= msg.created_at,
    ))).all()
    message_keys = [f"message:{message_id}:{user.id}" for message_id in message_ids]
    if message_keys:
        await db.execute(update(Notification).where(
            Notification.org_id == room.org_id, Notification.user_id == user.id,
            Notification.source == "messages", Notification.idempotency_key.in_(message_keys),
            Notification.read_at.is_(None),
        ).values(read_at=datetime.now(UTC)))
        if settings.notify_inbox and notify_client.configured():
            path = notify_client.user_path(room.org_id, user.email, "/notifications/read-messages")
            for offset in range(0, len(message_keys), 200):
                try:
                    await notify_client.request("POST", path, {"keys": message_keys[offset:offset + 200]})
                except Exception:  # noqa: BLE001 — preserve the local receipt
                    await notify_outbox.queue_receipts(db, room.org_id, user.id, "message", message_keys[offset:offset + 200])
    await db.commit()
    return await chat.unread_count(user=user, db=db, request=request)


def _add_message(
    db: AsyncSession, room: Conversation, user: User, kind: str, body: str, file_id: str | None = None,
    reply_to_id: str | None = None,
) -> Message:
    created_at = _room_clock(room)
    msg = Message(conversation_id=room.id, author_id=user.id, kind=kind, body=body,
                  file_id=file_id, reply_to_id=reply_to_id, created_at=created_at)
    db.add(msg)
    room.last_message_at = created_at
    return msg


async def _notify_room_members(db: AsyncSession, room: Conversation, author: User, msg: Message, request: Request) -> None:
    await db.flush()
    if room.task_card_id is not None:
        access = await task_access(request, db, author, room.task_card_id)
        emails = {email.strip().lower() for email in access["recipients"] if isinstance(email, str)}
        recipients = (await db.scalars(select(User).where(
            func.lower(User.email).in_(emails), User.id != author.id, User.deleted_at.is_(None),
            chat._active_colleague_clause(room.org_id),
        ))).all()
        recipients = [recipient for recipient in recipients
                      if await _task_recipient_can_read(db, recipient, room.org_id, access)]
        for recipient in recipients:
            await chat._task_room(db, room.org_id, room.task_card_id, room.title or "Task", author.id, recipient.id)
            member = await db.get(ConversationMember, {"conversation_id": room.id, "user_id": recipient.id})
            member.joined_at = chat.EPOCH
    else:
        recipients = (await db.scalars(select(User).join(ConversationMember, ConversationMember.user_id == User.id)
            .join(Conversation, Conversation.id == ConversationMember.conversation_id)
            .where(Conversation.id == room.id, User.id != author.id, chat._room_member_active()))).all()
    for recipient in recipients:
        await notif_svc.create(
            db, org_id=room.org_id, user_id=recipient.id, source="messages",
            title=f"{author.name}: {room.title}", body=chat._preview(msg.kind, msg.body)[:120],
            entity_namespace="messages", entity_type="conversation", entity_id=room.id,
            entity_url=f"/messages?room={room.id}", idempotency_key=f"message:{msg.id}:{recipient.id}",
        )


@router.post("/rooms/{room_id}", response_model=chat.MessageOut, status_code=201)
async def post_text(
    room_id: UUID, payload: chat.SendIn, request: Request, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    room, _ = await _room(db, user, room_id, request=request, lock=True)
    body = payload.body.strip()
    if not body:
        raise HTTPException(400, "Пустое сообщение")
    reply_to_id = await chat._resolve_reply_to(db, room.id, payload.reply_to_id)
    msg = _add_message(db, room, user, "text", body, reply_to_id=reply_to_id)
    await _notify_room_members(db, room, user, msg, request)
    await db.commit()
    return (await chat._message_out(db, [msg], user.id))[0]


@router.post("/rooms/{room_id}/files", response_model=chat.MessageOut, status_code=201)
async def post_file(
    room_id: UUID, request: Request, file: UploadFile = File(...), kind: str = Form("file"), body: str = Form(""),
    reply_to_id: str = Form(""),
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    room, _ = await _room(db, user, room_id, request=request, lock=True)
    row = await chat._store_chat_file(db, user, file, kind, private_chat=True)
    try:
        await db.flush()
        message_kind = "file" if kind == "screenshot" else kind
        resolved_reply = await chat._resolve_reply_to(db, room.id, reply_to_id.strip() or None)
        msg = _add_message(
            db, room, user, message_kind, body.strip()[:chat.MAX_BODY_CHARS], row.id,
            reply_to_id=resolved_reply,
        )
        await _notify_room_members(db, room, user, msg, request)
        await db.commit()
    except Exception:
        storage.delete_blob(row.stored_name)
        raise
    return (await chat._message_out(db, [msg], user.id))[0]


@router.get("/departments", response_model=list[DepartmentOut])
async def list_departments(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    actor = await _actor(db, user, admin=True)
    rows = (await db.execute(
        select(OrganizationDepartment.id, OrganizationDepartment.name, ConversationMember.user_id)
        .join(Conversation, Conversation.department_id == OrganizationDepartment.id)
        .outerjoin(ConversationMember, and_(
            ConversationMember.conversation_id == Conversation.id, chat._room_member_active(),
        ))
        .where(OrganizationDepartment.organization_id == actor.organization_id,
               Conversation.org_id == require_org_slug(user))
        .order_by(func.lower(OrganizationDepartment.name), OrganizationDepartment.id)
    )).all()
    departments: dict[str, DepartmentOut] = {}
    for uid, title, user_id in rows:
        entry = departments.setdefault(uid, DepartmentOut(id=uid, title=title, user_ids=[]))
        if user_id is not None:
            entry.user_ids.append(user_id)
    return list(departments.values())


@router.post("/departments", response_model=DepartmentOut, status_code=201)
async def create_department(payload: TitleIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    actor = await _actor(db, user, admin=True)
    title = _title(payload)
    dept = OrganizationDepartment(organization_id=actor.organization_id, name=title)
    db.add(dept)
    try:
        await db.flush()
        db.add(Conversation(org_id=require_org_slug(user), kind="department", title=title, department_id=dept.id))
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(409, "Отдел с таким названием уже существует") from exc
    return DepartmentOut(id=dept.id, title=title, user_ids=[])


@router.put("/departments/{department_id}/members", response_model=DepartmentOut)
async def set_department_members(
    department_id: UUID, payload: MembersIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    actor = await _actor(db, user, admin=True)
    org_id = require_org_slug(user)
    room = await db.scalar(
        select(Conversation).join(OrganizationDepartment, Conversation.department_id == OrganizationDepartment.id)
        .where(OrganizationDepartment.id == str(department_id),
               OrganizationDepartment.organization_id == actor.organization_id,
               Conversation.org_id == org_id, Conversation.kind == "department")
        .with_for_update(of=Conversation)
    )
    if room is None:
        raise HTTPException(404, "Отдел не найден")
    ids = {str(uid) for uid in payload.user_ids}
    await _replace_members(db, room, await _invitees(db, org_id, ids))
    await db.commit()
    return DepartmentOut(id=str(department_id), title=room.title or "", user_ids=sorted(ids))
