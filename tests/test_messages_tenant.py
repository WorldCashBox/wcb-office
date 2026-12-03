"""Exercise chat routes against an isolated in-memory database, never production."""

from __future__ import annotations

import sys
import os
import unittest
import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException
from sqlalchemy import JSON, MetaData, select, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import (
    Conversation, ConversationMember, Message, MessageRead, Organization, OrganizationDepartment,
    MembershipModuleGrant, Notification, NotificationDelivery, NotificationPreference, NotificationReadOutbox,
    OrganizationMembership, OrgSetting, StoredFile, User,
)
from app.routers import messages
from app.session_context import project_device_context


class MessageTenantTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        db_url = os.environ.get("TEST_MESSAGES_DATABASE_URL", "sqlite+aiosqlite:///:memory:")
        self.schema = None
        kwargs = {}
        if not db_url.startswith("sqlite"):
            from tests.support.disposable_db import assert_disposable_database_url
            assert_disposable_database_url(db_url)
            self.schema = "messages_test_" + uuid4().hex
            kwargs = {"connect_args": {"server_settings": {"search_path": self.schema}}}
        self.engine = create_async_engine(db_url, **kwargs)
        metadata = MetaData()
        for model in (User, Organization, OrganizationMembership, OrganizationDepartment, StoredFile,
                      Conversation, ConversationMember, Message, MessageRead, Notification, NotificationDelivery,
                      NotificationPreference, NotificationReadOutbox, OrgSetting, MembershipModuleGrant):
            table = model.__table__.to_metadata(metadata)
            for column in table.columns:
                if not self.schema and isinstance(column.type, JSONB):
                    column.type = JSON()
        async with self.engine.begin() as conn:
            if self.schema:
                await conn.execute(text(f'CREATE SCHEMA "{self.schema}"'))
            await conn.run_sync(metadata.create_all)
        self.db = async_sessionmaker(self.engine, expire_on_commit=False)()
        self.addAsyncCleanup(self.cleanup_database)
        self.me = User(id=str(uuid4()), email="me@test.invalid", password_hash="x", name="Me", org_id="a")
        self.peer = User(id=str(uuid4()), email="peer@test.invalid", password_hash="x", name="Peer", org_id="a")
        self.outsider = User(id=str(uuid4()), email="other@test.invalid", password_hash="x", name="Other", org_id="a")
        self.db.add_all([self.me, self.peer, self.outsider])
        await self.db.flush()
        for slug in ("a", "b"):
            org = Organization(id=str(uuid4()), name=slug, slug=slug, status="active")
            self.db.add(org)
            await self.db.flush()
            for user in (self.me, self.peer):
                self.db.add(OrganizationMembership(organization_id=org.id, user_id=user.id, status="active"))
        await self.db.flush()
        self.a = await messages._get_or_create_direct(self.db, "a", self.me.id, self.peer.id)
        self.b = await messages._get_or_create_direct(self.db, "b", self.me.id, self.peer.id)
        self.file = StoredFile(id=str(uuid4()), original_name="test.txt", stored_name="test.txt",
                               mime_type="text/plain", size=4, org_id="a")
        self.db.add(self.file)
        await self.db.flush()
        for conv, count in ((self.a, 2), (self.b, 1)):
            for i in range(count):
                self.db.add(Message(conversation_id=conv.id, author_id=self.peer.id, kind="text",
                                    body=f"{conv.org_id}-{i}", created_at=datetime.now(UTC),
                                    file_id=self.file.id if conv is self.a else None))
        await self.db.commit()
        from app.routers import message_rooms
        async def access(request, db, user, card_id):
            if user.org_id != "a" or user.id == self.outsider.id:
                raise HTTPException(404, "Chat unavailable")
            return {"title": "Example", "recipients": [self.me.email, self.peer.email]}
        self.enterContext(patch.object(message_rooms, "task_access", side_effect=access))

    async def cleanup_database(self):
        await self.db.close()
        if self.schema:
            async with self.engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{self.schema}" CASCADE'))
        await self.engine.dispose()

    def switch(self, slug):
        project_device_context(self.me, org_slug=slug, role="manager", modules=[])

    async def test_task_notifications_use_board_org_and_deduplicate_retries(self):
        with patch.object(messages, "_verify_signature"):
            for kind in ("moved", "due_soon", "assigned"):
                event = dict(type=kind, event_id=kind, org_id="b", card_id="card",
                             recipient_email=self.peer.email, actor_email=self.me.email)
                request = AsyncMock()
                request.body.return_value = json.dumps(event).encode()
                first = await messages.receive_task_event(request, db=self.db)
                retry = await messages.receive_task_event(request, db=self.db)
                self.assertTrue(first["created"])
                self.assertFalse(retry["created"])
        rows = (await self.db.scalars(select(Notification))).all()
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(n.user_id == self.peer.id and n.org_id == "b" for n in rows))

    async def test_assignments_share_one_task_group_and_keep_existing_members(self):
        with patch.object(messages, "_verify_signature"):
            for number, actor, recipient in ((1, self.me, self.peer), (2, self.peer, self.me)):
                request = AsyncMock()
                request.body.return_value = json.dumps({
                    "type": "assigned", "event_id": f"assign-{number}", "org_id": "a",
                    "card_id": "task-1", "card_title": "Example",
                    "recipient_email": recipient.email, "actor_email": actor.email,
                }).encode()
                self.assertTrue((await messages.receive_task_event(request, db=self.db))["created"])
        room = (await self.db.scalars(select(Conversation).where(
            Conversation.org_id == "a", Conversation.task_card_id == "task-1",
        ))).one()
        self.assertEqual(room.kind, "group")
        participants = (await self.db.scalars(select(ConversationMember).where(
            ConversationMember.conversation_id == room.id,
        ))).all()
        self.assertEqual({m.user_id for m in participants}, {self.me.id, self.peer.id})
        self.assertEqual(len((await self.db.scalars(select(Message).where(
            Message.conversation_id == room.id,
        ))).all()), 2)

    async def test_assignment_by_third_person_includes_task_author(self):
        org = await self.db.scalar(select(Organization).where(Organization.slug == "a"))
        self.db.add(OrganizationMembership(organization_id=org.id, user_id=self.outsider.id, status="active"))
        await self.db.commit()
        request = AsyncMock()
        request.body.return_value = json.dumps({
            "type": "assigned", "event_id": f"assignment:{self.peer.email}", "org_id": "a",
            "card_id": "third-party-task", "card_title": "Example",
            "actor_email": self.outsider.email, "recipient_email": self.peer.email,
            "task_author_email": self.me.email,
        }).encode()
        with patch.object(messages, "_verify_signature"):
            self.assertTrue((await messages.receive_task_event(request, db=self.db))["created"])
        room = await self.db.scalar(select(Conversation).where(Conversation.task_card_id == "third-party-task"))
        members = (await self.db.scalars(select(ConversationMember.user_id).where(
            ConversationMember.conversation_id == room.id,
        ))).all()
        self.assertEqual(set(members), {self.me.id, self.peer.id, self.outsider.id})

    async def test_legacy_assignment_does_not_include_author_from_another_org(self):
        self.outsider.org_id = "b"
        await self.db.commit()
        request = AsyncMock()
        request.body.return_value = json.dumps({
            "type": "assigned", "event_id": f"legacy:{self.peer.email}",
            "card_id": "legacy-task", "card_title": "Example",
            "actor_email": self.me.email, "recipient_email": self.peer.email,
            "task_author_email": self.outsider.email,
        }).encode()
        with patch.object(messages, "_verify_signature"):
            self.assertTrue((await messages.receive_task_event(request, db=self.db))["created"])
        room = await self.db.scalar(select(Conversation).where(Conversation.task_card_id == "legacy-task"))
        members = (await self.db.scalars(select(ConversationMember.user_id).where(
            ConversationMember.conversation_id == room.id,
        ))).all()
        self.assertEqual(set(members), {self.me.id, self.peer.id})

    async def test_read_task_room_marks_only_visible_assignment_notice(self):
        from app.routers import message_rooms

        with patch.object(messages, "_verify_signature"):
            request = AsyncMock()
            request.body.return_value = json.dumps({
                "type": "assigned", "event_id": f"assignment:{self.peer.email}", "org_id": "a",
                "card_id": "task-1", "card_title": "Example",
                "recipient_email": self.peer.email, "actor_email": self.me.email,
            }).encode()
            created = await messages.receive_task_event(request, db=self.db)
        notice = (await self.db.scalars(select(Notification))).one()
        self.assertIsNone(notice.read_at)
        msg = await self.db.get(Message, created["id"])
        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        from uuid import UUID
        await message_rooms.read_through(UUID(msg.conversation_id), message_rooms.ReceiptIn(through=UUID(msg.id)),
                                         user=self.peer, db=self.db, request=None)
        await self.db.refresh(notice)
        self.assertIsNotNone(notice.read_at)

    async def test_failed_notify_receipt_is_queued_for_retry(self):
        from app.routers import message_rooms
        from app.services import notify_outbox
        from uuid import UUID

        room = await messages._task_room(self.db, "a", "task-1", "Example", self.me.id, self.peer.id)
        msg = Message(conversation_id=room.id, author_id=self.me.id, kind="text", body="Hello",
                      created_at=datetime.now(UTC))
        self.db.add(msg)
        await self.db.commit()
        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        with patch.object(message_rooms.settings, "notify_inbox", True), \
             patch.object(message_rooms.notify_client, "configured", return_value=True), \
             patch.object(message_rooms.notify_client, "request", new=AsyncMock(side_effect=OSError("offline"))):
            await message_rooms.read_through(UUID(room.id), message_rooms.ReceiptIn(through=UUID(msg.id)),
                                             user=self.peer, db=self.db, request=None)
        pending = (await self.db.scalars(select(NotificationReadOutbox))).one()
        self.assertEqual((pending.org_id, pending.user_id, pending.key),
                         ("a", self.peer.id, f"message:{msg.id}:{self.peer.id}"))
        with patch.object(notify_outbox.settings, "notify_inbox", True), \
             patch.object(notify_outbox, "SessionLocal", async_sessionmaker(self.engine, expire_on_commit=False)), \
             patch.object(notify_outbox.notify_client, "configured", return_value=True), \
             patch.object(notify_outbox.notify_client, "request", new=AsyncMock(return_value={"marked": 1})) as request:
            self.assertEqual(await notify_outbox.resend_receipts(), 1)
            self.assertEqual(await notify_outbox.resend_receipts(), 0)
            self.assertEqual(request.await_count, 1)
        self.db.expire_all()
        self.assertEqual((await self.db.scalars(select(NotificationReadOutbox))).all(), [])

    async def test_offline_notice_is_forwarded_as_already_read(self):
        from app.routers import message_rooms
        from app.services import notify_outbox
        from uuid import UUID

        room = await messages._task_room(self.db, "a", "offline-task", "Example", self.me.id, self.peer.id)
        msg = Message(conversation_id=room.id, author_id=self.me.id, kind="text", body="Offline",
                      created_at=datetime.now(UTC))
        self.db.add(msg)
        await self.db.flush()
        notice = Notification(user_id=self.peer.id, org_id="a", body="Offline", source="messages",
                              idempotency_key=f"message:{msg.id}:{self.peer.id}")
        self.db.add(notice)
        await self.db.commit()
        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        with patch.object(message_rooms.settings, "notify_inbox", False):
            await message_rooms.read_through(UUID(room.id), message_rooms.ReceiptIn(through=UUID(msg.id)),
                                             user=self.peer, db=self.db, request=None)
        with patch.object(notify_outbox.settings, "notify_inbox", True), \
             patch.object(notify_outbox, "SessionLocal", async_sessionmaker(self.engine, expire_on_commit=False)), \
             patch.object(notify_outbox.notify_client, "configured", return_value=True), \
             patch.object(notify_outbox.notify_client, "send_event", new=AsyncMock()) as send:
            self.assertEqual(await notify_outbox.resend_outbox(), 1)
        payload = send.await_args.args[0]
        self.assertTrue(payload["silent"])
        self.assertIsNotNone(payload["read_at"])
        self.assertEqual(payload["idempotency_key"], notice.idempotency_key)

    async def test_task_room_lookup_requires_membership_and_organization(self):
        from app.routers import message_rooms

        room = await messages._task_room(self.db, "a", "task-private", "Example", self.me.id, self.peer.id)
        await self.db.commit()
        self.switch("a")
        self.assertEqual((await message_rooms.task_room("task-private", request=None, user=self.me, db=self.db))["id"], room.id)
        from uuid import UUID
        with self.assertRaises(HTTPException):
            await message_rooms.set_group_members(UUID(room.id), message_rooms.MembersIn(user_ids=[]),
                                                   user=self.me, db=self.db, request=None)
        self.switch("b")
        with self.assertRaises(HTTPException):
            await message_rooms.task_room("task-private", request=None, user=self.me, db=self.db)
        project_device_context(self.outsider, org_slug="a", role="manager", modules=[])
        with self.assertRaises(HTTPException):
            await message_rooms.task_room("task-private", request=None, user=self.outsider, db=self.db)

    async def test_task_room_creation_cannot_join_existing_private_room(self):
        room = await messages._task_room(self.db, "a", "task-private", "Example", self.me.id, self.peer.id)
        org = (await self.db.scalars(select(Organization).where(Organization.slug == "a"))).one()
        self.db.add(OrganizationMembership(organization_id=org.id, user_id=self.outsider.id, status="active"))
        await self.db.commit()
        request = AsyncMock()
        request.body.return_value = json.dumps({
            "org_id": "a", "card_id": "task-private", "card_title": "Example",
            "actor_email": self.outsider.email, "recipient_email": self.peer.email,
            "board_department": "development",
        }).encode()
        from types import SimpleNamespace
        with patch.object(messages, "_verify_signature"), \
             patch("app.routers.workspaces.current_workspace", new=AsyncMock(return_value=SimpleNamespace(active_role="developer"))), \
             patch("app.services.entitlements.materialize.entitled_module_keys", new=AsyncMock(return_value={"board"})), \
             patch("app.services.entitlements.materialize.modules_for_membership", new=AsyncMock(return_value=["board"])), \
             self.assertRaises(HTTPException):
            await messages.create_task_room_from_tasks(request, db=self.db)
        members = (await self.db.scalars(select(ConversationMember).where(
            ConversationMember.conversation_id == room.id,
        ))).all()
        self.assertEqual({member.user_id for member in members}, {self.me.id, self.peer.id})

    async def test_invitation_denies_recipient_without_task_department_access(self):
        from types import SimpleNamespace
        request = AsyncMock()
        request.body.return_value = json.dumps({
            "org_id": "a", "card_id": "task-1", "card_title": "Example", "board_department": "engineering",
            "actor_email": self.me.email, "recipient_email": self.peer.email,
        }).encode()
        with patch.object(messages, "_verify_signature"), \
             patch("app.routers.workspaces.current_workspace", new=AsyncMock(return_value=SimpleNamespace(active_role="developer"))), \
             patch("app.services.entitlements.materialize.entitled_module_keys", new=AsyncMock(return_value={"board"})), \
             patch("app.services.entitlements.materialize.modules_for_membership", new=AsyncMock(return_value=["board"])), \
             self.assertRaises(HTTPException) as exc:
            await messages.create_task_room_from_tasks(request, db=self.db)
        self.assertEqual(exc.exception.status_code, 403)
        self.assertIsNone(await self.db.scalar(select(Conversation.id).where(Conversation.task_card_id == "task-1")))

    async def test_invitation_checks_persisted_workspace_assignment(self):
        from app.routers.workspaces import Configuration
        from app.workspace_policy import default_workspace_roles

        org = Organization(name="WCB", slug="wcb", status="active")
        self.db.add(org)
        await self.db.flush()
        for user in (self.me, self.peer):
            self.db.add(OrganizationMembership(organization_id=org.id, user_id=user.id,
                                                role="manager", status="active"))
        config = Configuration(roles=default_workspace_roles("wcb"), assignments={self.peer.id: ["developer"]})
        setting = OrgSetting(org_id="wcb", key="workspace.configuration", value=config.model_dump(mode="json"))
        self.db.add(setting)
        await self.db.commit()
        event = {"org_id": "wcb", "card_id": "wcb-card", "card_title": "Example",
                 "board_department": "engineering", "actor_email": self.me.email,
                 "recipient_email": self.peer.email}
        request = AsyncMock()
        request.body.return_value = json.dumps(event).encode()
        with patch.object(messages, "_verify_signature"), \
             patch("app.services.entitlements.materialize.entitled_module_keys", new=AsyncMock(return_value={"board"})):
            with self.assertRaises(HTTPException) as exc:
                await messages.create_task_room_from_tasks(request, db=self.db)
            self.assertEqual(exc.exception.status_code, 403)
            config.assignments[self.peer.id] = ["engineer"]
            setting.value = config.model_dump(mode="json")
            await self.db.commit()
            result = await messages.create_task_room_from_tasks(request, db=self.db)
            self.assertTrue(result["id"])

    async def test_counts_and_read_receipts_are_independent(self):
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 2)
        self.switch("b")
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 1)
        await messages.mark_thread_read(self.peer.id, request=None, user=self.me, db=self.db)
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 0)
        self.switch("a")
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 2)

    async def test_read_legacy_task_event_marks_its_notification(self):
        self.switch("a")
        event_id = f"legacy:{self.me.email}"
        event = Message(conversation_id=self.a.id, author_id=self.peer.id, kind="task_event",
                        body="Assigned", event_id=event_id, created_at=datetime.now(UTC))
        note = Notification(user_id=self.me.id, org_id="a", body="Assigned", source="tasks",
                            idempotency_key=f"task-event:{event_id}")
        self.db.add_all([event, note])
        await self.db.commit()
        await messages.mark_thread_read(self.peer.id, request=None, user=self.me, db=self.db, through=event.id)
        await self.db.refresh(note)
        self.assertIsNotNone(note.read_at)

    async def test_single_notification_read_does_not_read_other_messages(self):
        from app.routers import notifications

        self.switch("a")
        first = (await self.db.scalars(select(Message).where(
            Message.conversation_id == self.a.id,
        ).order_by(Message.created_at))).first()
        notice = Notification(user_id=self.me.id, org_id="a", body="Первое", source="messages",
                              idempotency_key=f"message:{first.id}:{self.me.id}")
        self.db.add(notice)
        await self.db.commit()
        with patch.object(notifications, "_from_notify", return_value=False):
            await notifications.read_notification(notice.id, user=self.me, db=self.db)
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 1)

    @unittest.skipUnless(os.environ.get("TEST_NOTIFY_URL"), "requires disposable local Notify")
    async def test_real_notify_and_office_sync_receipts_both_directions(self):
        from contextlib import ExitStack
        from uuid import UUID
        from app.routers import message_rooms, notifications
        from app.services import notify_client, notifications as notification_service

        configs = {id(config): config for config in (
            messages.settings, message_rooms.settings, notifications.settings, notify_client.settings, notification_service.settings,
        )}.values()
        with ExitStack() as stack:
            for config in configs:
                stack.enter_context(patch.object(config, "notify_inbox", True))
                stack.enter_context(patch.object(config, "notify_url", os.environ["TEST_NOTIFY_URL"]))
                stack.enter_context(patch.object(config, "notify_producer_secret", "integration-secret"))
            self.switch("a")
            sent = await messages.send_text(self.peer.id, messages.SendIn(body="First"), user=self.me, db=self.db)
            project_device_context(self.peer, org_slug="a", role="manager", modules=[])
            notices = await notifications.list_notifications(limit=100, unread_only=False, user=self.peer, db=self.db)
            notice = next(item for item in notices if item.body == "First")
            await notifications.read_notification(notice.id, user=self.peer, db=self.db)
            self.assertEqual((await messages.unread_count(request=None, user=self.peer, db=self.db)).count, 0)
            self.switch("a")
            sent2 = await messages.send_text(self.peer.id, messages.SendIn(body="Second"), user=self.me, db=self.db)
            project_device_context(self.peer, org_slug="a", role="manager", modules=[])
            await messages.mark_thread_read(self.me.id, request=None, user=self.peer, db=self.db, through=sent2.id)
            refreshed = await notifications.list_notifications(limit=100, unread_only=False, user=self.peer, db=self.db)
            self.assertFalse(next(item for item in refreshed if item.body == "Second").unread)
            self.assertNotEqual(sent.id, sent2.id)
            event = {"type": "assigned", "event_id": f"{uuid4()}:{self.peer.email}", "org_id": "a",
                     "card_id": "integration-card", "card_title": "Unique integration task",
                     "actor_email": self.me.email, "recipient_email": self.peer.email}
            request = AsyncMock()
            request.body.return_value = json.dumps(event).encode()
            with patch.object(messages, "_verify_signature"):
                created = await messages.receive_task_event(request, db=self.db)
            assigned = await self.db.get(Message, created["id"])
            await message_rooms.read_through(UUID(assigned.conversation_id),
                message_rooms.ReceiptIn(through=UUID(assigned.id)), user=self.peer, db=self.db)
            refreshed = await notifications.list_notifications(limit=100, unread_only=False, user=self.peer, db=self.db)
            self.assertFalse(next(item for item in refreshed if "Unique integration task" in item.body).unread)
            self.switch("a")
            room_message = await message_rooms.post_text(UUID(assigned.conversation_id),
                messages.SendIn(body="Group integration"), user=self.me, db=self.db)
            project_device_context(self.peer, org_slug="a", role="manager", modules=[])
            self.assertEqual((await messages.unread_count(request=None, user=self.peer, db=self.db)).count, 1)
            await notifications.read_all_notifications(user=self.peer, db=self.db)
            self.assertEqual((await messages.unread_count(request=None, user=self.peer, db=self.db)).count, 0)
            read = await self.db.get(MessageRead, (room_message.id, self.peer.id))
            self.assertIsNotNone(read)

    async def test_read_all_links_only_notified_messages(self):
        from app.routers import notifications

        self.switch("a")
        first = (await self.db.scalars(select(Message).where(
            Message.conversation_id == self.a.id,
        ).order_by(Message.created_at))).first()
        self.db.add(Notification(user_id=self.me.id, org_id="a", body="Первое", source="messages",
                                 idempotency_key=f"message:{first.id}:{self.me.id}"))
        await self.db.commit()
        with patch.object(notifications, "_from_notify", return_value=False):
            result = await notifications.read_all_notifications(user=self.me, db=self.db)
        self.assertEqual(result.marked, 1)
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 1)
        await notifications._read_linked_message(self.db, self.me, f"message:{first.id}:{self.me.id}")
        await self.db.commit()
        self.assertEqual((await messages.unread_count(request=None, user=self.me, db=self.db)).count, 1)

    async def test_history_and_send_use_separate_threads(self):
        self.assertNotEqual(self.a.id, self.b.id)
        self.switch("b")
        thread = await messages.get_thread(self.peer.id, limit=50, user=self.me, db=self.db)
        self.assertEqual([m.body for m in thread.messages], ["b-0"])
        sent = await messages.send_text(self.peer.id, messages.SendIn(body="new-b"), user=self.me, db=self.db)
        stored = await self.db.get(Message, sent.id)
        self.assertEqual(stored.conversation_id, self.b.id)
        notice = (await self.db.scalars(select(Notification))).one()
        self.assertEqual((notice.org_id, notice.user_id), ("b", self.peer.id))
        self.assertEqual(notice.entity_url, f"/messages?peer={self.me.id}")
        self.assertEqual(notice.body, "new-b")
        later = await messages.send_text(self.peer.id, messages.SendIn(body="later"), user=self.me, db=self.db)
        project_device_context(self.peer, org_slug="b", role="manager", modules=[])
        await messages.mark_thread_read(self.me.id, request=None, user=self.peer, db=self.db, through=sent.id)
        await self.db.refresh(notice)
        self.assertIsNotNone(notice.read_at)
        pending = (await self.db.scalars(select(Notification).where(Notification.read_at.is_(None)))).one()
        self.assertEqual(pending.idempotency_key, f"message:{later.id}:{self.peer.id}")
        self.switch("a")
        thread = await messages.get_thread(self.peer.id, limit=50, user=self.me, db=self.db)
        self.assertEqual([m.body for m in thread.messages], ["a-0", "a-1"])

    async def test_peer_receipt_updates_an_empty_poll_within_the_current_org(self):
        self.switch("a")
        sent = await messages.send_text(self.peer.id, messages.SendIn(body="first"), user=self.me, db=self.db)
        later = await messages.send_text(self.peer.id, messages.SendIn(body="second"), user=self.me, db=self.db)
        thread = await messages.get_thread(self.peer.id, limit=50, user=self.me, db=self.db)
        self.assertIsNone(thread.peer_last_read_at)

        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        await messages.send_text(self.me.id, messages.SendIn(body="reply"), user=self.peer, db=self.db)
        await messages.mark_thread_read(self.me.id, request=None, user=self.peer, db=self.db, through=sent.id)
        self.switch("a")
        poll = await messages.get_thread(
            self.peer.id, after=datetime.now(UTC), limit=50, user=self.me, db=self.db,
        )
        self.assertEqual(poll.messages, [])
        self.assertEqual(poll.peer_last_read_at, sent.created_at)
        self.assertLess(poll.peer_last_read_at, later.created_at)
        self.switch("b")
        other_org = await messages.get_thread(self.peer.id, limit=50, user=self.me, db=self.db)
        self.assertIsNone(other_org.peer_last_read_at)

    async def test_pasted_screenshot_is_a_private_file_with_a_caption(self):
        from base64 import b64decode
        from io import BytesIO
        from starlette.datastructures import Headers, UploadFile

        self.switch("a")
        png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=")
        def upload(content):
            return UploadFile(BytesIO(content), filename="Скриншот.png", headers=Headers({"content-type": "image/png"}))

        with patch.object(messages.storage, "write_bytes") as write:
            with self.assertRaises(HTTPException) as rejected:
                await messages.send_file(
                    self.peer.id, file=upload(b"not a PNG"), kind="screenshot", body="", reply_to_id="",
                    user=self.me, db=self.db,
                )
            self.assertEqual(rejected.exception.status_code, 400)
            write.assert_not_called()
            sent = await messages.send_file(
                self.peer.id, file=upload(png), kind="screenshot", body="Подпись", reply_to_id="",
                user=self.me, db=self.db,
            )
        self.assertEqual((sent.kind, sent.body, sent.file.mime_type), ("file", "Подпись", "image/png"))
        row = await self.db.get(StoredFile, sent.file.id)
        self.assertTrue(row.private_chat)
        project_device_context(self.outsider, org_slug="a", role="manager", modules=[])
        with self.assertRaises(HTTPException) as outsider:
            await messages.download_file(row.id, request=None, user=self.outsider, db=self.db)
        self.assertEqual(outsider.exception.status_code, 404)
        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        with patch.object(messages.storage, "read_bytes", return_value=png):
            response = await messages.download_file(row.id, request=None, user=self.peer, db=self.db)
        self.assertEqual(response.body, png)
        self.assertTrue(response.headers["Content-Disposition"].startswith("inline"))

    async def test_contacts_require_membership_not_legacy_user_org(self):
        self.switch("b")
        self.assertEqual((await messages._colleague(self.db, self.me, self.peer.id)).id, self.peer.id)
        with self.assertRaises(HTTPException) as ctx:
            await messages._colleague(self.db, self.me, self.outsider.id)
        self.assertEqual(ctx.exception.status_code, 404)

    async def test_contact_list_and_previews_are_scoped(self):
        self.switch("b")
        contacts = await messages.list_contacts(user=self.me, db=self.db)
        self.assertEqual([c.user_id for c in contacts], [self.peer.id])
        self.assertEqual(contacts[0].unread, 1)
        self.assertEqual(contacts[0].last_message.preview, "b-0")
        self.assertEqual(contacts[0].conversation_id, self.b.id)

    async def test_attachment_requires_current_org(self):
        self.switch("b")
        with patch.object(messages.storage, "read_bytes") as read:
            with self.assertRaises(HTTPException) as ctx:
                await messages.download_file(self.file.id, request=None, user=self.me, db=self.db)
            self.assertEqual(ctx.exception.status_code, 404)
            read.assert_not_called()
        self.switch("a")
        with patch.object(messages.storage, "read_bytes", return_value=b"test"):
            response = await messages.download_file(self.file.id, request=None, user=self.me, db=self.db)
            self.assertEqual(response.body, b"test")

    async def test_missing_org_fails_closed(self):
        self.switch("")
        with self.assertRaises(HTTPException) as ctx:
            await messages.unread_count(request=None, user=self.me, db=self.db)
        self.assertEqual(ctx.exception.status_code, 403)
