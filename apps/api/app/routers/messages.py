"""Office chat: direct conversations, files, voice notes, and Tasks-service events."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from datetime import UTC, datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user, require_org_slug
from app.models import (
    Conversation, ConversationMember, Message, MessageRead, Notification, Organization,
    OrganizationMembership, StoredFile, User,
)
from app.services import files_storage as storage
from app.services import notification_prefs as prefs_svc
from app.services import notifications as notif_svc
from app.services import notify_client
from app.services import notify_outbox

MAX_BODY_CHARS = 4000
EVENT_MAX_SKEW_SEC = 300
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
INLINE_MIME_PREFIXES = ("image/", "audio/")

router = APIRouter(prefix="/messages", tags=["messages"])
# Signed machine-to-machine route: no user session, auth is the HMAC signature.
events_router = APIRouter(prefix="/messages", tags=["messages"])


class FileBrief(BaseModel):
    id: str
    name: str
    mime_type: str
    size: int


class ReplyOut(BaseModel):
    id: str
    author_name: str | None
    body: str
    kind: str


class MessageOut(BaseModel):
    id: str
    author_id: str | None
    author_name: str | None
    mine: bool
    kind: str
    body: str
    file: FileBrief | None = None
    entity_url: str | None = None
    entity_id: str | None = None
    reply_to: ReplyOut | None = None
    created_at: datetime
    edited_at: datetime | None = None


class LastMessageOut(BaseModel):
    kind: str
    preview: str
    created_at: datetime


class ContactOut(BaseModel):
    user_id: str
    name: str
    conversation_id: str | None
    unread: int
    last_message: LastMessageOut | None


class ThreadOut(BaseModel):
    conversation_id: str | None
    messages: list[MessageOut]


class DirectThreadOut(ThreadOut):
    peer_last_read_at: datetime | None = None


class UnreadOut(BaseModel):
    count: int


class SendIn(BaseModel):
    body: str = Field(min_length=1, max_length=MAX_BODY_CHARS)
    reply_to_id: str | None = None


class EditIn(BaseModel):
    body: str = Field(min_length=1, max_length=MAX_BODY_CHARS)


class TaskEventIn(BaseModel):
    event_id: str = Field(min_length=1, max_length=255)
    type: str = Field(pattern="^(assigned|updated|commented|mentioned|overdue|due_soon|moved)$")
    org_id: str | None = None
    actor_email: str = ""
    task_author_email: str | None = Field(default=None, max_length=320)
    recipient_email: str
    card_id: str = Field(min_length=1, max_length=255)
    card_title: str = Field(default="", max_length=300)
    text: str = Field(default="", max_length=2000)


class TaskRoomIn(BaseModel):
    org_id: str = Field(min_length=1, max_length=100)
    card_id: str = Field(min_length=1, max_length=255)
    card_title: str = Field(min_length=1, max_length=300)
    actor_email: str = Field(min_length=1, max_length=320)
    recipient_email: str = Field(min_length=1, max_length=320)
    board_department: str = Field(pattern="^(development|engineering|managers|marketing)$")
    origin_department: str | None = Field(default=None, pattern="^(development|engineering|managers|marketing)$")


def _direct_key(a: str, b: str) -> str:
    lo, hi = sorted((a, b))
    return f"{lo}:{hi}"


def _reply_preview_body(kind: str, body: str) -> str:
    text = (body or "").strip()
    if text:
        return text[:160]
    if kind == "voice":
        return "Голосовое"
    if kind == "file":
        return "Файл"
    if kind == "task_event":
        return "Задача"
    return "Сообщение"


async def _resolve_reply_to(
    db: AsyncSession, conversation_id: str, reply_to_id: str | None
) -> str | None:
    if not reply_to_id:
        return None
    parent = await db.get(Message, reply_to_id)
    if parent is None or parent.conversation_id != conversation_id:
        raise HTTPException(status_code=400, detail="Сообщение для ответа не найдено")
    return parent.id


def _preview(kind: str, body: str) -> str:
    if kind == "voice":
        return "Голосовое сообщение"
    if kind == "file":
        return body.strip() or "Файл"
    return body.strip()[:120]


async def _colleague(db: AsyncSession, me: User, user_id: str) -> User:
    org_id = require_org_slug(me)
    if user_id == me.id:
        raise HTTPException(status_code=400, detail="Нельзя писать самому себе")
    other = (
        await db.execute(
            select(User).where(
                User.id == user_id,
                User.deleted_at.is_(None),
                _active_colleague_clause(org_id),
            )
        )
    ).scalar_one_or_none()
    if other is None:
        raise HTTPException(status_code=404, detail="Not found")
    return other


def _active_colleague_clause(org_id: str):
    return (
        select(OrganizationMembership.id)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .where(
            OrganizationMembership.user_id == User.id,
            OrganizationMembership.status == "active",
            Organization.slug == org_id,
            Organization.status == "active",
        )
        .exists()
    )


ROOM_KINDS = ("group", "department")


def _room_member_active(member=ConversationMember):
    return (
        select(OrganizationMembership.id)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .join(User, User.id == OrganizationMembership.user_id)
        .where(
            OrganizationMembership.id == member.organization_membership_id,
            OrganizationMembership.user_id == member.user_id,
            OrganizationMembership.status == "active",
            User.deleted_at.is_(None),
            Organization.slug == Conversation.org_id,
            Organization.status == "active",
            member.joined_at.is_not(None),
        )
        .correlate(Conversation, member)
        .exists()
    )


def _visible_chat_message():
    return or_(
        Conversation.kind == "direct",
        and_(Conversation.kind.in_(ROOM_KINDS), _room_member_active(),
             Message.created_at >= ConversationMember.joined_at),
    )


async def _find_direct(db: AsyncSession, org_id: str, a: str, b: str) -> Conversation | None:
    return (
        await db.execute(select(Conversation).where(
            Conversation.org_id == org_id,
            Conversation.kind == "direct",
            Conversation.direct_key == _direct_key(a, b),
        ))
    ).scalar_one_or_none()


async def _get_or_create_direct(db: AsyncSession, org_id: str, a: str, b: str) -> Conversation:
    existing = await _find_direct(db, org_id, a, b)
    if existing:
        return existing
    conv = Conversation(org_id=org_id, kind="direct", direct_key=_direct_key(a, b))
    conv.members = [ConversationMember(user_id=a), ConversationMember(user_id=b)]
    try:
        async with db.begin_nested():
            db.add(conv)
            await db.flush()
    except IntegrityError:
        existing = await _find_direct(db, org_id, a, b)
        if existing:
            return existing
        raise
    return conv


async def _task_room(db: AsyncSession, org_id: str, card_id: str, title: str, actor_id: str,
                     recipient_id: str, *, require_existing_member: bool = False) -> Conversation:
    """Create the task room once, then add participants without removing existing ones."""
    query = select(Conversation).where(
        Conversation.org_id == org_id, Conversation.task_card_id == card_id,
    ).with_for_update()
    room = await db.scalar(query)
    created = False
    if room is None:
        try:
            async with db.begin_nested():
                room = Conversation(org_id=org_id, kind="group", task_card_id=card_id,
                                    title=title[:100], owner_id=actor_id)
                db.add(room)
                await db.flush()
                created = True
        except IntegrityError:
            room = await db.scalar(query)
            if room is None:
                raise
    if require_existing_member and not created:
        allowed = await db.scalar(select(ConversationMember.user_id).join(Conversation).where(
            Conversation.id == room.id, ConversationMember.user_id == actor_id, _room_member_active(),
        ))
        if not allowed:
            raise HTTPException(404, "Чат недоступен")
    memberships = (await db.scalars(
        select(OrganizationMembership)
        .join(Organization, Organization.id == OrganizationMembership.organization_id)
        .where(Organization.slug == org_id, Organization.status == "active",
               OrganizationMembership.status == "active",
               OrganizationMembership.user_id.in_([actor_id, recipient_id]))
    )).all()
    if {m.user_id for m in memberships} != {actor_id, recipient_id}:
        raise HTTPException(404, "Участник задачи недоступен")
    existing = {m.user_id: m for m in (await db.scalars(select(ConversationMember).where(
        ConversationMember.conversation_id == room.id,
        ConversationMember.user_id.in_([actor_id, recipient_id]),
    ))).all()}
    now = datetime.now(UTC)
    for membership in memberships:
        member = existing.get(membership.user_id)
        if member is None:
            db.add(ConversationMember(conversation_id=room.id, user_id=membership.user_id,
                                      organization_membership_id=membership.id, joined_at=now))
        elif member.organization_membership_id != membership.id:
            member.organization_membership_id = membership.id
            member.joined_at = now
            member.last_read_at = None
    room.title = title[:100]
    await db.flush()
    return room


async def _message_out(
    db: AsyncSession, rows: list[Message], me_id: str
) -> list[MessageOut]:
    author_ids = {m.author_id for m in rows if m.author_id}
    file_ids = {m.file_id for m in rows if m.file_id}
    reply_ids = {m.reply_to_id for m in rows if m.reply_to_id}
    parents: dict[str, Message] = {}
    if reply_ids:
        parents = {
            p.id: p
            for p in (
                await db.execute(select(Message).where(Message.id.in_(reply_ids)))
            ).scalars()
        }
        author_ids |= {p.author_id for p in parents.values() if p.author_id}
    names: dict[str, str] = {}
    if author_ids:
        names = {
            uid: name
            for uid, name in (
                await db.execute(select(User.id, User.name).where(User.id.in_(author_ids)))
            ).all()
        }
    files: dict[str, StoredFile] = {}
    if file_ids:
        files = {
            f.id: f
            for f in (
                await db.execute(select(StoredFile).where(StoredFile.id.in_(file_ids)))
            ).scalars()
        }
    out: list[MessageOut] = []
    for m in rows:
        f = files.get(m.file_id) if m.file_id else None
        parent = parents.get(m.reply_to_id) if m.reply_to_id else None
        out.append(
            MessageOut(
                id=m.id,
                author_id=m.author_id,
                author_name=names.get(m.author_id) if m.author_id else None,
                mine=m.author_id == me_id,
                kind=m.kind,
                body=m.body,
                file=(
                    FileBrief(id=f.id, name=f.original_name, mime_type=f.mime_type, size=f.size)
                    if f and not f.deleted_at
                    else None
                ),
                entity_url=m.entity_url,
                entity_id=m.entity_id,
                reply_to=(
                    ReplyOut(
                        id=parent.id,
                        author_name=names.get(parent.author_id) if parent.author_id else None,
                        body=_reply_preview_body(parent.kind, parent.body),
                        kind=parent.kind,
                    )
                    if parent
                    else None
                ),
                created_at=m.created_at,
                edited_at=m.edited_at,
            )
        )
    return out


async def _editable_message(db: AsyncSession, user: User, message_id: str) -> Message:
    msg = await db.get(Message, message_id)
    if msg is None:
        raise HTTPException(404, "Сообщение не найдено")
    member = await db.scalar(
        select(ConversationMember).where(
            ConversationMember.conversation_id == msg.conversation_id,
            ConversationMember.user_id == user.id,
        )
    )
    if member is None:
        raise HTTPException(404, "Сообщение не найдено")
    if msg.author_id != user.id:
        raise HTTPException(403, "Можно менять только свои сообщения")
    if msg.kind != "text":
        raise HTTPException(400, "Редактировать можно только текст")
    return msg


async def _post(
    db: AsyncSession,
    conv: Conversation,
    *,
    author: User,
    recipient_id: str,
    kind: str,
    body: str,
    file_id: str | None = None,
    reply_to_id: str | None = None,
) -> Message:
    now = datetime.now(UTC)
    resolved_reply = await _resolve_reply_to(db, conv.id, reply_to_id)
    msg = Message(
        conversation_id=conv.id,
        author_id=author.id,
        kind=kind,
        body=body,
        file_id=file_id,
        reply_to_id=resolved_reply,
        created_at=now,
    )
    db.add(msg)
    conv.last_message_at = now
    await db.flush()
    await notif_svc.create(
        db,
        org_id=conv.org_id,
        user_id=recipient_id,
        source="messages",
        title=f"{author.name} пишет",
        body=_preview(kind, body)[:120],
        entity_namespace="messages",
        entity_type="conversation",
        entity_id=conv.id,
        entity_url=f"/messages?peer={quote(author.id)}",
        idempotency_key=f"message:{msg.id}:{recipient_id}",
    )
    return msg


def _unread_clause(me_id: str):
    """Messages the user has not read: from others (or system) after last_read_at."""
    return and_(
        or_(Message.author_id.is_(None), Message.author_id != me_id),
        Message.created_at > func.coalesce(ConversationMember.last_read_at, EPOCH),
        ~select(MessageRead.message_id).where(
            MessageRead.message_id == Message.id, MessageRead.user_id == me_id,
        ).exists(),
    )


@router.get("/contacts", response_model=list[ContactOut])
async def list_contacts(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ContactOut]:
    org_id = require_org_slug(user)
    colleagues = (
        await db.execute(
            select(User)
            .where(_active_colleague_clause(org_id), User.deleted_at.is_(None), User.id != user.id)
            .order_by(User.name.asc())
        )
    ).scalars().all()

    convs = (
        await db.execute(
            select(Conversation)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .where(
                ConversationMember.user_id == user.id,
                Conversation.kind == "direct",
                Conversation.org_id == org_id,
            )
        )
    ).scalars().all()
    by_peer: dict[str, Conversation] = {}
    for c in convs:
        a, _, b = (c.direct_key or "").partition(":")
        peer = b if a == user.id else a
        by_peer[peer] = c

    conv_ids = [c.id for c in convs]
    unread: dict[str, int] = {}
    last: dict[str, Message] = {}
    if conv_ids:
        unread = {
            cid: n
            for cid, n in (
                await db.execute(
                    select(Message.conversation_id, func.count())
                    .join(
                        ConversationMember,
                        and_(
                            ConversationMember.conversation_id == Message.conversation_id,
                            ConversationMember.user_id == user.id,
                        ),
                    )
                    .where(Message.conversation_id.in_(conv_ids), _unread_clause(user.id))
                    .group_by(Message.conversation_id)
                )
            ).all()
        }
        last = {
            m.conversation_id: m
            for m in (
                await db.execute(
                    select(Message)
                    .where(Message.conversation_id.in_(conv_ids))
                    .distinct(Message.conversation_id)
                    .order_by(Message.conversation_id, Message.created_at.desc())
                )
            ).scalars()
        }

    out: list[ContactOut] = []
    for c in colleagues:
        conv = by_peer.get(c.id)
        lm = last.get(conv.id) if conv else None
        out.append(
            ContactOut(
                user_id=c.id,
                name=c.name,
                conversation_id=conv.id if conv else None,
                unread=unread.get(conv.id, 0) if conv else 0,
                last_message=(
                    LastMessageOut(
                        kind=lm.kind,
                        preview=_preview(lm.kind, lm.body),
                        created_at=lm.created_at,
                    )
                    if lm
                    else None
                ),
            )
        )
    # Active chats first (latest message on top), then the rest alphabetically.
    out.sort(
        key=lambda x: (
            x.last_message is None,
            -(x.last_message.created_at.timestamp()) if x.last_message else 0,
            x.name.lower(),
        )
    )
    return out


@router.get("/unread-count", response_model=UnreadOut)
async def unread_count(
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UnreadOut:
    org_id = require_org_slug(user)
    total = await db.scalar(
        select(func.count())
        .select_from(Message)
        .join(
            ConversationMember,
            and_(
                ConversationMember.conversation_id == Message.conversation_id,
                ConversationMember.user_id == user.id,
            ),
        )
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Conversation.org_id == org_id, Conversation.task_card_id.is_(None), _unread_clause(user.id), _visible_chat_message())
    )
    task_rows = (await db.execute(
        select(Conversation.task_card_id, func.count()).select_from(Message)
        .join(ConversationMember, and_(ConversationMember.conversation_id == Message.conversation_id,
                                       ConversationMember.user_id == user.id))
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Conversation.org_id == org_id, Conversation.task_card_id.is_not(None),
               _unread_clause(user.id), _visible_chat_message())
        .group_by(Conversation.task_card_id)
    )).all()
    from app.routers.message_rooms import task_access
    for card_id, count in task_rows:
        try:
            access = await task_access(request, db, user, card_id)
        except HTTPException as exc:
            if exc.status_code == 404:
                continue
            if exc.status_code == 503:
                break
            raise
        if user.email.strip().lower() in {email.strip().lower() for email in access["recipients"] if isinstance(email, str)}:
            total = (total or 0) + count
    return UnreadOut(count=int(total or 0))


@router.get("/dm/{user_id}", response_model=DirectThreadOut)
async def get_thread(
    user_id: str,
    after: datetime | None = None,
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> DirectThreadOut:
    await _colleague(db, user, user_id)
    conv = await _find_direct(db, require_org_slug(user), user.id, user_id)
    if conv is None:
        return DirectThreadOut(conversation_id=None, messages=[])
    q = select(Message).where(Message.conversation_id == conv.id)
    if after is not None:
        rows = (
            await db.execute(
                q.where(
                    or_(
                        Message.created_at > after,
                        and_(Message.edited_at.is_not(None), Message.edited_at > after),
                    )
                )
                .order_by(Message.created_at.asc())
                .limit(200)
            )
        ).scalars().all()
    else:
        newest = (
            await db.execute(q.order_by(Message.created_at.desc()).limit(limit))
        ).scalars().all()
        rows = list(reversed(newest))
    peer_last_read_at = await db.scalar(
        select(ConversationMember.last_read_at).where(
            ConversationMember.conversation_id == conv.id,
            ConversationMember.user_id == user_id,
        )
    )
    if peer_last_read_at is not None and peer_last_read_at.tzinfo is None:
        peer_last_read_at = peer_last_read_at.replace(tzinfo=UTC)
    return DirectThreadOut(
        conversation_id=conv.id,
        messages=await _message_out(db, list(rows), user.id),
        peer_last_read_at=peer_last_read_at,
    )


@router.post("/dm/{user_id}/read", response_model=UnreadOut)
async def mark_thread_read(
    user_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    through: str | None = None,
) -> UnreadOut:
    await _colleague(db, user, user_id)
    conv = await _find_direct(db, require_org_slug(user), user.id, user_id)
    if conv is not None:
        cutoff = datetime.now(UTC)
        if through is not None:
            seen = await db.get(Message, through)
            if seen is None or seen.conversation_id != conv.id:
                raise HTTPException(400, "Message is outside this conversation")
            cutoff = seen.created_at
        receipt = datetime.now(UTC)
        # A receipt may be retried or arrive after one from another tab.
        await db.execute(
            ConversationMember.__table__.update()
            .where(
                ConversationMember.conversation_id == conv.id,
                ConversationMember.user_id == user.id,
                or_(ConversationMember.last_read_at.is_(None), ConversationMember.last_read_at < cutoff),
            )
            .values(last_read_at=cutoff)
        )
        ids = select(Message.id).where(Message.conversation_id == conv.id, Message.author_id == user_id,
                                       Message.kind.in_(("text", "file", "voice")), Message.created_at <= cutoff)
        result = await db.stream_scalars(ids)
        async for batch in result.partitions(200):
            keys = [f"message:{message_id}:{user.id}" for message_id in batch]
            await db.execute(Notification.__table__.update().where(
                Notification.org_id == conv.org_id, Notification.user_id == user.id,
                Notification.source == "messages", Notification.read_at.is_(None),
                Notification.idempotency_key.in_(keys),
            ).values(read_at=receipt))
            if settings.notify_inbox and notify_client.configured():
                path = notify_client.user_path(conv.org_id, user.email, "/notifications/read-messages")
                try:
                    await notify_client.request("POST", path, {"keys": keys})
                except Exception:  # noqa: BLE001 — the local receipt must still commit
                    await notify_outbox.queue_receipts(db, conv.org_id, user.id, "message", keys)
        # Historical task events remain in direct messages. Their notification
        # keys are separate from ordinary chat message keys.
        events = await db.stream_scalars(select(Message.event_id).where(
            Message.conversation_id == conv.id, Message.author_id == user_id,
            Message.kind == "task_event", Message.created_at <= cutoff, Message.event_id.is_not(None),
        ))
        suffix = ":" + user.email.strip().lower()
        async for batch in events.partitions(200):
            keys = [f"task-event:{event_id}" for event_id in batch if event_id.endswith(suffix)]
            if not keys:
                continue
            await db.execute(Notification.__table__.update().where(
                Notification.org_id == conv.org_id, Notification.user_id == user.id,
                Notification.read_at.is_(None), Notification.idempotency_key.in_(keys),
            ).values(read_at=receipt))
            if settings.notify_inbox and notify_client.configured():
                path = notify_client.user_path(conv.org_id, user.email, "/notifications/read-task-events")
                try:
                    await notify_client.request("POST", path, {"keys": keys})
                except Exception:  # noqa: BLE001 — retry alongside the saved receipt
                    await notify_outbox.queue_receipts(db, conv.org_id, user.id, "task", keys)
        await db.commit()
    return await unread_count(user=user, db=db, request=request)


@router.patch("/{message_id}", response_model=MessageOut)
async def edit_message(
    message_id: str,
    payload: EditIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    msg = await _editable_message(db, user, message_id)
    body = payload.body.strip()
    if not body:
        raise HTTPException(400, "Пустое сообщение")
    msg.body = body
    msg.edited_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(msg)
    return (await _message_out(db, [msg], user.id))[0]


@router.post("/dm/{user_id}", response_model=MessageOut, status_code=201)
async def send_text(
    user_id: str,
    payload: SendIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    await _colleague(db, user, user_id)
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Пустое сообщение")
    conv = await _get_or_create_direct(db, require_org_slug(user), user.id, user_id)
    msg = await _post(
        db, conv, author=user, recipient_id=user_id, kind="text", body=body,
        reply_to_id=payload.reply_to_id,
    )
    await db.commit()
    return (await _message_out(db, [msg], user.id))[0]


def _is_screenshot(mime: str, raw: bytes) -> bool:
    if mime == "image/png":
        return raw.startswith(b"\x89PNG\r\n\x1a\n")
    if mime == "image/jpeg":
        return raw.startswith(b"\xff\xd8\xff")
    return mime == "image/webp" and raw.startswith(b"RIFF") and raw[8:12] == b"WEBP"


async def _store_chat_file(
    db: AsyncSession, user: User, file: UploadFile, kind: str, *, private_chat: bool = False,
) -> StoredFile:
    if kind not in ("file", "voice", "screenshot"):
        raise HTTPException(status_code=400, detail="kind must be file|voice|screenshot")
    raw = await file.read(storage.MAX_FILE_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="Пустой файл")
    if len(raw) > storage.MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="Файл слишком большой (макс. 15 МБ)")
    mime = (file.content_type or "").split(";")[0].strip() or "application/octet-stream"
    if kind == "screenshot" and not _is_screenshot(mime, raw):
        raise HTTPException(status_code=400, detail="Скриншот должен быть в формате PNG, JPEG или WebP")
    if kind == "voice" and not mime.startswith("audio/") and mime != "video/webm":
        raise HTTPException(status_code=400, detail="Голосовое должно быть аудио")

    original = storage.sanitize_filename(file.filename or ("voice.webm" if kind == "voice" else "file"))
    stored_name = storage.make_stored_name(original)
    storage.write_bytes(stored_name, raw)
    row = StoredFile(
        original_name=original,
        stored_name=stored_name,
        mime_type=mime[:255],
        size=len(raw),
        sha256=storage.sha256_hex(raw),
        org_id=require_org_slug(user),
        private_chat=private_chat or kind == "screenshot",
        uploaded_by=user.id,
    )
    db.add(row)
    return row


@router.post("/dm/{user_id}/files", response_model=MessageOut, status_code=201)
async def send_file(
    user_id: str,
    file: UploadFile = File(...),
    kind: str = Form("file"),
    body: str = Form(""),
    reply_to_id: str = Form(""),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    await _colleague(db, user, user_id)
    row = await _store_chat_file(db, user, file, kind)
    try:
        await db.flush()
        conv = await _get_or_create_direct(db, require_org_slug(user), user.id, user_id)
        msg = await _post(
            db, conv, author=user, recipient_id=user_id, kind="file" if kind == "screenshot" else kind,
            body=body.strip()[:MAX_BODY_CHARS], file_id=row.id,
            reply_to_id=reply_to_id.strip() or None,
        )
        await db.commit()
    except Exception:
        storage.delete_blob(row.stored_name)
        raise
    return (await _message_out(db, [msg], user.id))[0]


@router.get("/files/{file_id}/content")
async def download_file(
    file_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    org_id = require_org_slug(user)
    allowed = await db.scalar(
        select(func.count())
        .select_from(Message)
        .join(
            ConversationMember,
            and_(
                ConversationMember.conversation_id == Message.conversation_id,
                ConversationMember.user_id == user.id,
            ),
        )
        .join(Conversation, Conversation.id == Message.conversation_id)
        .where(Message.file_id == file_id, Conversation.org_id == org_id, _visible_chat_message())
    )
    if allowed:
        task_card_id = await db.scalar(select(Conversation.task_card_id).join(Message).where(
            Message.file_id == file_id, Conversation.org_id == org_id,
            Conversation.task_card_id.is_not(None),
        ))
        if task_card_id:
            from app.routers.message_rooms import task_access
            await task_access(request, db, user, task_card_id)
    row = await db.get(StoredFile, file_id) if allowed else None
    if row is None or row.deleted_at or row.org_id != org_id:
        raise HTTPException(status_code=404, detail="Not found")
    try:
        data = storage.read_bytes(row.stored_name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File blob missing") from None
    mime = row.mime_type or "application/octet-stream"
    inline = mime.lower().startswith(INLINE_MIME_PREFIXES)
    headers = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
    if row.private_chat:
        # A private attachment opened as its own document must not get Office privileges.
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'"
        inline = inline and mime.lower() != "image/svg+xml"
    disposition = "inline" if inline else "attachment"
    headers["Content-Disposition"] = f"{disposition}; filename*=UTF-8''{quote(row.original_name)}"
    return Response(
        content=data,
        media_type=mime,
        headers=headers,
    )


_EVENT_TEXT = {
    "assigned": "Назначена задача",
    "updated": "Изменена задача",
    "commented": "Новый комментарий в задаче",
    "mentioned": "Вас упомянули в задаче",
    "overdue": "Просрочена задача",
    "due_soon": "Срок задачи истекает сегодня",
    "moved": "Изменена стадия задачи",
}


def _verify_signature(raw: bytes, timestamp: str | None, signature: str | None) -> None:
    secret = settings.tasks_events_secret
    if not secret:
        raise HTTPException(status_code=503, detail="Task events are not configured")
    try:
        ts = int(timestamp or "")
    except ValueError:
        raise HTTPException(status_code=401, detail="Bad timestamp") from None
    if abs(time.time() - ts) > EVENT_MAX_SKEW_SEC:
        raise HTTPException(status_code=401, detail="Stale timestamp")
    expected = hmac.new(secret.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    if not signature or not hmac.compare_digest(expected, signature):
        raise HTTPException(status_code=401, detail="Bad signature")


@events_router.post("/task-rooms")
async def create_task_room_from_tasks(
    request: Request, x_tasks_timestamp: str | None = Header(default=None),
    x_tasks_signature: str | None = Header(default=None), db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    raw = await request.body()
    _verify_signature(raw, x_tasks_timestamp, x_tasks_signature)
    try:
        payload = TaskRoomIn.model_validate_json(raw)
    except ValueError as exc:
        raise HTTPException(422, "Некорректный запрос") from exc
    emails = {payload.actor_email.strip().lower(), payload.recipient_email.strip().lower()}
    if len(emails) != 2:
        raise HTTPException(400, "Выберите другого участника")
    people = {u.email.lower(): u for u in (await db.scalars(select(User).where(
        func.lower(User.email).in_(emails), User.deleted_at.is_(None), _active_colleague_clause(payload.org_id),
    ))).all()}
    if set(people) != emails:
        raise HTTPException(404, "Участник недоступен")
    actor = people[payload.actor_email.strip().lower()]
    recipient = people[payload.recipient_email.strip().lower()]
    # Match the Tasks workspace/department authorization for the invitee, using
    # their own active organization membership rather than the caller's context.
    from app.routers.workspaces import current_workspace
    from app.roles import legacy_role_from_membership
    from app.services.entitlements.materialize import entitled_module_keys, modules_for_membership
    from app.session_context import project_device_context
    membership = await db.scalar(select(OrganizationMembership).join(Organization).where(
        Organization.slug == payload.org_id, Organization.status == "active",
        OrganizationMembership.user_id == recipient.id, OrganizationMembership.status == "active",
    ))
    organization = await db.scalar(select(Organization).where(Organization.slug == payload.org_id))
    if membership is None or organization is None:
        raise HTTPException(404, "Участник недоступен")
    recipient_modules = await modules_for_membership(
        db, entitled=await entitled_module_keys(db, organization.id), slug=payload.org_id,
        membership=membership, prev_modules=recipient.modules if recipient.org_id == payload.org_id else [],
    )
    recipient_role = legacy_role_from_membership(membership.role)
    project_device_context(recipient, org_slug=payload.org_id, role=recipient_role, modules=recipient_modules)
    policy = await current_workspace(db, recipient)
    role = policy.active_role or ("administrator" if recipient_role == "admin" else None)
    department = {"developer": "development", "engineer": "engineering", "manager": "managers",
                  "marketer": "marketing"}.get(role, "development")
    if "board" not in recipient_modules or (role not in ("administrator", "leader") and
            department not in (payload.board_department, payload.origin_department)):
        raise HTTPException(403, "У сотрудника нет доступа к задаче")
    existing = await db.scalar(select(Conversation).where(
        Conversation.org_id == payload.org_id, Conversation.task_card_id == payload.card_id,
    ).with_for_update())
    if existing is not None:
        allowed = await db.scalar(select(ConversationMember.user_id).join(Conversation).where(
            Conversation.id == existing.id, ConversationMember.user_id == actor.id, _room_member_active(),
        ))
        if not allowed:
            raise HTTPException(404, "Чат недоступен")
    room = await _task_room(db, payload.org_id, payload.card_id, payload.card_title, actor.id, recipient.id,
                            require_existing_member=True)
    await db.commit()
    return {"id": room.id}


@events_router.post("/events")
async def receive_task_event(
    request: Request,
    x_tasks_timestamp: str | None = Header(default=None),
    x_tasks_signature: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    raw = await request.body()
    _verify_signature(raw, x_tasks_timestamp, x_tasks_signature)
    try:
        event = TaskEventIn(**json.loads(raw))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail="Invalid event") from exc

    title = event.card_title.strip() or "без названия"
    body = f"{_EVENT_TEXT[event.type]} «{title}»"
    if event.text.strip():
        body += f": {event.text.strip()}"
    entity_url = f"/tasks?card={quote(event.card_id)}"

    emails = [event.recipient_email.strip().lower()]
    if event.type not in ("overdue", "due_soon"):
        emails.append(event.actor_email.strip().lower())
    if event.type == "assigned" and event.task_author_email:
        emails.append(event.task_author_email.strip().lower())
    users = {
        u.email.lower(): u
        for u in (
            await db.execute(
                select(User).where(
                    func.lower(User.email).in_(emails),
                    User.deleted_at.is_(None),
                    _active_colleague_clause(event.org_id) if event.org_id else True,
                )
            )
        ).scalars()
    }
    recipient = users.get(event.recipient_email.strip().lower())
    if recipient is None:
        return {"id": None, "created": False, "ignored": True}

    kind = "task_overdue" if event.type == "overdue" else "task_events"
    org_id = event.org_id or recipient.org_id
    cfg = await prefs_svc.kind_config(db, recipient.id, org_id, kind)

    if event.type in ("overdue", "due_soon", "moved"):
        # System reminder, no actor: inbox only, never a chat message.
        if cfg is None:
            return {"id": None, "created": False}
        row, created = await notif_svc.create(
            db,
            user_id=recipient.id,
            title="Срок задачи " + event.text if event.type == "due_soon" and event.text else _EVENT_TEXT[event.type],
            body=f"«{title}»" if event.type == "due_soon" else body,
            priority="high",
            source="tasks",
            tags=["tasks", event.type],
            org_id=org_id,
            entity_namespace="tasks",
            entity_type="card",
            entity_id=event.card_id,
            entity_url=entity_url,
            idempotency_key=f"task-event:{event.event_id}",
            kind=f"tasks.{event.type}",
            task_title=title,
        )
        await db.commit()
        return {"id": row.id, "created": created}

    existing = (
        await db.execute(select(Message).where(Message.event_id == event.event_id))
    ).scalar_one_or_none()
    if existing:
        return {"id": existing.id, "created": False}

    actor = users.get(event.actor_email.strip().lower())
    if actor is None or actor.id == recipient.id or (not event.org_id and actor.org_id != recipient.org_id):
        return {"id": None, "created": False, "ignored": True}

    if event.type == "assigned":
        conv = await _task_room(db, org_id, event.card_id, title, actor.id, recipient.id)
        creator = users.get((event.task_author_email or "").strip().lower())
        if (creator and creator.id not in (actor.id, recipient.id)
                and (event.org_id or creator.org_id == org_id)):
            conv = await _task_room(db, org_id, event.card_id, title, actor.id, creator.id)
        # The same event is visible to every group member, so address the
        # assignee by name instead of copying the personal "вас" notification.
        body = f"{actor.name} назначил(а) {recipient.name} на задачу «{title}»"
    else:
        conv = await _get_or_create_direct(db, org_id, actor.id, recipient.id)
    now = datetime.now(UTC)
    msg = Message(
        conversation_id=conv.id,
        author_id=actor.id,
        kind="task_event",
        body=body[:MAX_BODY_CHARS],
        entity_namespace="tasks",
        entity_type="card",
        entity_id=event.card_id,
        entity_url=entity_url,
        event_id=event.event_id,
        created_at=now,
    )
    db.add(msg)
    conv.last_message_at = now
    if cfg is not None:
        await notif_svc.create(
            db,
            user_id=recipient.id,
            title=_EVENT_TEXT[event.type],
            body=f"«{title}»" + (f": {event.text.strip()}" if event.text.strip() else ""),
            source="tasks",
            tags=["tasks", event.type],
            org_id=org_id,
            entity_namespace="tasks",
            entity_type="card",
            entity_id=event.card_id,
            entity_url=entity_url,
            idempotency_key=f"task-event:{event.event_id}",
            kind=f"tasks.{event.type}",
            task_title=title,
        )
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return {"id": None, "created": False}
    return {"id": msg.id, "created": True}
