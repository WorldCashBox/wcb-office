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
    Conversation, ConversationMember, Message, Organization, OrganizationDepartment,
    Notification, NotificationDelivery, NotificationPreference, OrganizationMembership, StoredFile, User,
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
                      Conversation, ConversationMember, Message, Notification, NotificationDelivery,
                      NotificationPreference):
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

    async def test_counts_and_read_receipts_are_independent(self):
        self.assertEqual((await messages.unread_count(user=self.me, db=self.db)).count, 2)
        self.switch("b")
        self.assertEqual((await messages.unread_count(user=self.me, db=self.db)).count, 1)
        await messages.mark_thread_read(self.peer.id, user=self.me, db=self.db)
        self.assertEqual((await messages.unread_count(user=self.me, db=self.db)).count, 0)
        self.switch("a")
        self.assertEqual((await messages.unread_count(user=self.me, db=self.db)).count, 2)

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
        await messages.mark_thread_read(self.me.id, user=self.peer, db=self.db, through=sent.id)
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
        await messages.mark_thread_read(self.me.id, user=self.peer, db=self.db, through=sent.id)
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
                    self.peer.id, file=upload(b"not a PNG"), kind="screenshot", body="", user=self.me, db=self.db,
                )
            self.assertEqual(rejected.exception.status_code, 400)
            write.assert_not_called()
            sent = await messages.send_file(
                self.peer.id, file=upload(png), kind="screenshot", body="Подпись", user=self.me, db=self.db,
            )
        self.assertEqual((sent.kind, sent.body, sent.file.mime_type), ("file", "Подпись", "image/png"))
        row = await self.db.get(StoredFile, sent.file.id)
        self.assertTrue(row.private_chat)
        project_device_context(self.outsider, org_slug="a", role="manager", modules=[])
        with self.assertRaises(HTTPException) as outsider:
            await messages.download_file(row.id, user=self.outsider, db=self.db)
        self.assertEqual(outsider.exception.status_code, 404)
        project_device_context(self.peer, org_slug="a", role="manager", modules=[])
        with patch.object(messages.storage, "read_bytes", return_value=png):
            response = await messages.download_file(row.id, user=self.peer, db=self.db)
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
                await messages.download_file(self.file.id, user=self.me, db=self.db)
            self.assertEqual(ctx.exception.status_code, 404)
            read.assert_not_called()
        self.switch("a")
        with patch.object(messages.storage, "read_bytes", return_value=b"test"):
            response = await messages.download_file(self.file.id, user=self.me, db=self.db)
            self.assertEqual(response.body, b"test")

    async def test_missing_org_fails_closed(self):
        self.switch("")
        with self.assertRaises(HTTPException) as ctx:
            await messages.unread_count(user=self.me, db=self.db)
        self.assertEqual(ctx.exception.status_code, 403)
