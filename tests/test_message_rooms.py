"""HTTP and database contracts for Office group and department chats."""
from __future__ import annotations

import sys
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy import JSON, MetaData, select, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.config import settings
from app.database import get_db
from app.dependencies import get_current_user
from app.main import app
from app.models import Base, Organization, OrganizationMembership, User
from app.session_context import project_device_context


class MessageRoomTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("TEST_MESSAGES_DATABASE_URL", "sqlite+aiosqlite:///:memory:")
        schema = None
        kwargs = {}
        if not url.startswith("sqlite"):
            from tests.support.disposable_db import assert_disposable_database_url
            assert_disposable_database_url(url)
            schema = "rooms_test_" + uuid4().hex
            kwargs["connect_args"] = {"server_settings": {"search_path": schema}}
        engine = create_async_engine(url, **kwargs)
        self.addAsyncCleanup(engine.dispose)
        if schema:
            async def drop_schema():
                async with engine.begin() as connection:
                    await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
            self.addAsyncCleanup(drop_schema)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        self.db = sessions()
        self.addAsyncCleanup(self.db.close)
        metadata = MetaData()
        for table in Base.metadata.tables.values():
            if table.name not in {
                "users", "organizations", "organization_memberships", "organization_departments",
                "files", "conversations", "conversation_members", "messages", "message_reads", "notifications",
                "notification_deliveries", "notification_preferences", "notification_read_outbox",
            }:
                continue
            copy = table.to_metadata(metadata)
            for column in copy.columns:
                if schema is None and isinstance(column.type, JSONB):
                    column.type = JSON()
            for index in copy.indexes:
                where = index.dialect_options["postgresql"].get("where")
                if where is not None:
                    index.dialect_options["sqlite"]["where"] = where
        async with engine.begin() as connection:
            if schema:
                await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            await connection.run_sync(metadata.create_all)

        self.org = Organization(name="Office A", slug="a", status="active")
        other = Organization(name="Office B", slug="b", status="active")
        self.owner = User(email="owner@test.invalid", name="Автор", password_hash="x", org_id="a")
        self.peer = User(email="peer@test.invalid", name="Коллега", password_hash="x", org_id="a")
        self.late = User(email="late@test.invalid", name="Новый", password_hash="x", org_id="a")
        self.foreign = User(email="other@test.invalid", name="Другой", password_hash="x", org_id="b")
        self.db.add_all([self.org, other, self.owner, self.peer, self.late, self.foreign])
        await self.db.flush()
        for user, org, role in ((self.owner, self.org, "admin"), (self.peer, self.org, "manager"),
                                (self.late, self.org, "manager"), (self.peer, other, "manager"),
                                (self.foreign, other, "manager")):
            self.db.add(OrganizationMembership(
                organization_id=org.id, user_id=user.id, status="active", role=role,
            ))
        await self.db.commit()
        self.as_user(self.owner, role="admin")
        self.task_allowed = {self.owner.id, self.peer.id, self.late.id}
        self.task_recipients = [self.owner.email, self.peer.email]

        async def fake_task_access(request, db, user, card_id):
            from fastapi import HTTPException
            if user.id not in self.task_allowed:
                raise HTTPException(404, "Chat unavailable")
            return {"title": "Task", "recipients": self.task_recipients}

        self.enterContext(patch("app.routers.message_rooms.task_access", side_effect=fake_task_access))
        self.enterContext(patch("app.routers.message_rooms._task_recipient_can_read", new=AsyncMock(return_value=True)))

        async def local_db():
            async with sessions() as session:
                yield session

        saved = app.dependency_overrides.copy()
        app.dependency_overrides[get_db] = local_db
        app.dependency_overrides[get_current_user] = lambda: self.actor
        self.addCleanup(setattr, app, "dependency_overrides", saved)
        tmp = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(settings, "files_upload_dir", tmp))
        self.client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    def as_user(self, user, *, org="a", role="manager", modules=None):
        self.actor = user
        project_device_context(user, org_slug=org, role=role, modules=modules or [])

    async def call(self, method, path, status=200, **kwargs):
        response = await self.client.request(method, "/api/v1/messages" + path, **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        return response

    async def group(self):
        return (await self.call("POST", "/groups", 201, json={
            "title": "Релиз", "user_ids": [self.peer.id],
        })).json()["id"]

    async def test_room_message_creates_and_reads_only_recipient_notice(self):
        from app.models import Notification

        room = await self.group()
        first = (await self.call("POST", f"/rooms/{room}", 201, json={"body": "Первое"})).json()
        await self.call("POST", f"/rooms/{room}", 201, json={"body": "Второе"})
        self.as_user(self.peer)
        recipient_id = self.peer.id
        await self.call("POST", f"/rooms/{room}/read", json={"through": first["id"]})
        self.db.expire_all()
        notes = (await self.db.scalars(select(Notification).order_by(Notification.created_at))).all()
        self.assertEqual(len(notes), 2)
        by_key = {note.idempotency_key: note for note in notes}
        self.assertIsNotNone(by_key[f"message:{first['id']}:{recipient_id}"].read_at)
        self.assertEqual(sum(note.read_at is None for note in notes), 1)

    async def test_signed_assignment_and_message_share_task_group(self):
        import hashlib
        import hmac
        import json
        import time
        from app.models import Notification

        event = {"event_id": f"assignment:{self.peer.email}", "type": "assigned", "org_id": "a",
                 "card_id": "card-1", "card_title": "Подготовить отчёт",
                 "actor_email": self.owner.email, "recipient_email": self.peer.email}
        body = json.dumps(event).encode()
        timestamp = str(int(time.time()))
        signature = hmac.new(b"test-secret", timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
        headers = {"Content-Type": "application/json", "X-Tasks-Timestamp": timestamp,
                   "X-Tasks-Signature": signature}
        with patch.object(settings, "tasks_events_secret", "test-secret"):
            created = await self.client.post("/api/v1/messages/events", content=body, headers=headers)
            self.assertTrue(created.json()["created"])
            duplicate = await self.client.post("/api/v1/messages/events", content=body, headers=headers)
            self.assertFalse(duplicate.json()["created"])
        room = (await self.call("GET", "/task-room/card-1")).json()["id"]
        self.as_user(self.peer)
        history = (await self.call("GET", f"/rooms/{room}")).json()["messages"]
        self.assertEqual(len(history), 1)
        self.assertIn("Коллега", history[0]["body"])
        self.assertNotIn("вас", history[0]["body"])
        await self.call("POST", f"/rooms/{room}/read", json={"through": history[0]["id"]})
        sent = (await self.call("POST", f"/rooms/{room}", 201, json={"body": "Принято"})).json()
        self.as_user(self.owner, role="admin")
        history = (await self.call("GET", f"/rooms/{room}")).json()["messages"]
        self.assertEqual([item["id"] for item in history], [created.json()["id"], sent["id"]])
        self.db.expire_all()
        notices = (await self.db.scalars(select(Notification))).all()
        self.assertEqual(len(notices), 2)
        self.assertEqual(sum(item.read_at is None for item in notices), 1)

    async def test_last_task_group_member_cannot_orphan_the_conversation(self):
        from app.routers.messages import _task_room

        room = await _task_room(self.db, "a", "card-orphan", "Задача", self.owner.id, self.peer.id)
        await self.db.commit()
        rooms = (await self.call("GET", "/rooms")).json()
        self.assertEqual(next(item for item in rooms if item["id"] == room.id)["task_card_id"], "card-orphan")
        await self.call("DELETE", f"/groups/{room.id}/membership", 403)
        self.as_user(self.peer)
        await self.call("DELETE", f"/groups/{room.id}/membership", 403)
        lookup = (await self.call("GET", "/task-room/card-orphan")).json()
        self.assertEqual(lookup["id"], room.id)

    async def test_task_access_history_notifications_and_revocation(self):
        from app.models import Notification

        late_id, peer_id = self.late.id, self.peer.id
        owner_email, late_email = self.owner.email, self.late.email
        room = (await self.call("GET", "/task-room/card-access")).json()["id"]
        sent = (await self.call("POST", f"/rooms/{room}", 201, json={"body": "First"})).json()
        uploaded = (await self.call("POST", f"/rooms/{room}/files", 201,
            files={"file": ("brief.txt", b"private", "text/plain")})).json()
        self.as_user(self.late)
        self.assertEqual(len((await self.call("GET", f"/rooms/{room}")).json()["messages"]), 2)
        self.assertEqual((await self.call("GET", "/unread-count")).json()["count"], 0)
        await self.call("POST", f"/rooms/{room}", 201, json={"body": "Reply"})
        self.db.expire_all()
        notices = (await self.db.scalars(select(Notification))).all()
        self.assertFalse(any(note.user_id == late_id for note in notices))
        self.assertTrue(any(note.user_id == peer_id for note in notices))
        self.task_recipients = [owner_email, late_email]
        await self.db.refresh(self.late)
        self.as_user(self.late)
        await self.call("POST", f"/rooms/{room}", 201, json={"body": "Changed"})
        self.db.expire_all()
        notices = (await self.db.scalars(select(Notification))).all()
        self.assertEqual(sum(note.user_id == peer_id for note in notices), 3)
        self.task_allowed.remove(late_id)
        await self.db.refresh(self.late)
        self.as_user(self.late)
        await self.call("GET", f"/rooms/{room}", 404)
        await self.call("GET", "/files/" + uploaded["file"]["id"] + "/content", 404)
        self.assertFalse(any(item["id"] == room for item in (await self.call("GET", "/rooms")).json()))

    async def test_cannot_invite_a_user_only_active_in_another_organization(self):
        await self.call("POST", "/groups", 404, json={"title": "Релиз", "user_ids": [self.foreign.id]})
        self.assertEqual((await self.call("GET", "/rooms")).json(), [])

    async def test_room_accepts_a_pasted_screenshot_as_an_image_with_caption(self):
        from base64 import b64decode

        room = await self.group()
        png = b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=")
        sent = (await self.call("POST", f"/rooms/{room}/files", 201, files={
            "file": ("Скриншот.png", png, "image/png"),
        }, data={"kind": "screenshot", "body": "Для проверки"})).json()
        self.assertEqual((sent["kind"], sent["body"]), ("file", "Для проверки"))
        self.as_user(self.peer)
        response = await self.call("GET", "/files/" + sent["file"]["id"] + "/content")
        self.assertEqual(response.content, png)
        self.as_user(self.late)
        await self.call("GET", "/files/" + sent["file"]["id"] + "/content", 404)

    async def test_group_is_private_including_files_and_organization_switch(self):
        room = await self.group()
        uri = "/rooms/" + room
        uploaded = await self.call("POST", uri + "/files", 201, files={
            "file": ("brief.txt", b"private", "text/plain"),
        })
        asset = "/files/" + uploaded.json()["file"]["id"] + "/content"
        self.as_user(self.late, role="admin")
        await self.call("GET", uri, 404)
        await self.call("GET", asset, 404)
        self.as_user(self.peer, org="b")
        await self.call("GET", uri, 404)
        await self.call("GET", asset, 404)
        self.as_user(self.peer)
        self.assertEqual((await self.call("GET", asset)).content, b"private")

    async def test_late_joiner_cannot_see_old_history_preview_or_file(self):
        room = await self.group()
        uri = "/rooms/" + room
        uploaded = await self.call("POST", uri + "/files", 201, files={
            "file": ("old.txt", b"old", "text/plain"),
        }, data={"body": "старое"})
        old = uploaded.json()
        await self.call("PUT", "/groups/" + room + "/members", json={"user_ids": [self.peer.id, self.late.id]})
        self.as_user(self.late)
        self.assertEqual((await self.call("GET", uri)).json()["messages"], [])
        listed = (await self.call("GET", "/rooms")).json()[0]
        self.assertIsNone(listed["last_message"])
        self.assertEqual(listed["unread"], 0)
        await self.call("GET", "/files/" + old["file"]["id"] + "/content", 404)
        self.as_user(self.owner, role="admin")
        new = (await self.call("POST", uri, 201, json={"body": "новое"})).json()
        self.as_user(self.late)
        self.assertEqual([m["body"] for m in (await self.call("GET", uri)).json()["messages"]], ["новое"])
        await self.call("POST", uri + "/read", 400, json={"through": old["id"]})
        self.assertEqual((await self.call("GET", "/unread-count")).json(), {"count": 1})
        await self.call("POST", uri + "/read", json={"through": new["id"]})
        self.assertEqual((await self.call("GET", "/unread-count")).json(), {"count": 0})
        self.as_user(self.peer)
        self.assertEqual((await self.call("GET", "/unread-count")).json(), {"count": 2})

    async def test_room_file_is_not_available_in_shared_file_api(self):
        room = await self.group()
        upload = await self.call("POST", "/rooms/" + room + "/files", 201, files={
            "file": ("room.txt", b"room only", "text/plain"),
        })
        file_id = upload.json()["file"]["id"]
        self.as_user(self.late, role="admin", modules=["board"])
        paths = [
            ("GET", f"/api/v1/files/{file_id}/content", {}),
            ("DELETE", f"/api/v1/files/{file_id}", {}),
            ("POST", f"/api/v1/files/{file_id}/links", {"json": {"entity_type": "task_card", "entity_id": "task"}}),
        ]
        for method, path, kwargs in paths:
            response = await self.client.request(method, path, **kwargs)
            self.assertEqual(response.status_code, 404, method)
        self.as_user(self.peer, modules=["board"])
        response = await self.call("GET", "/files/" + file_id + "/content")
        self.assertEqual(response.content, b"room only")

    async def test_private_svg_is_downloaded_instead_of_opened_as_a_document(self):
        room = await self.group()
        upload = await self.call("POST", "/rooms/" + room + "/files", 201, files={
            "file": ("diagram.svg", b'<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml"),
        })
        self.as_user(self.peer)
        response = await self.call("GET", "/files/" + upload.json()["file"]["id"] + "/content")
        self.assertTrue(response.headers["Content-Disposition"].startswith("attachment;"))
        self.assertIn("sandbox", response.headers["Content-Security-Policy"])

    async def test_removed_member_loses_history_and_cannot_post(self):
        room = await self.group()
        uri = "/rooms/" + room
        await self.call("POST", uri, 201, json={"body": "Во время участия"})
        await self.call("PUT", "/groups/" + room + "/members", json={"user_ids": []})
        self.as_user(self.peer)
        await self.call("GET", uri, 404)
        await self.call("POST", uri, 404, json={"body": "Уже вышел"})
        self.assertEqual((await self.call("GET", "/unread-count")).json(), {"count": 0})
        self.as_user(self.owner, role="admin")
        await self.call("PUT", "/groups/" + room + "/members", json={"user_ids": [self.peer.id]})
        self.as_user(self.peer)
        self.assertEqual((await self.call("GET", uri)).json()["messages"], [])

    async def test_new_org_membership_does_not_restore_group_access(self):
        room = await self.group()
        member = await self.db.scalar(select(OrganizationMembership).where(
            OrganizationMembership.organization_id == self.org.id,
            OrganizationMembership.user_id == self.peer.id,
        ))
        member.status = "revoked"
        await self.db.flush()
        self.db.add(OrganizationMembership(organization_id=self.org.id, user_id=self.peer.id,
                                           status="active", role="manager"))
        await self.db.commit()
        self.as_user(self.peer)
        await self.call("GET", "/rooms/" + room, 404)
        self.assertEqual((await self.call("GET", "/rooms")).json(), [])

    async def test_owner_can_leave_and_next_member_can_manage_group(self):
        room = await self.group()
        self.as_user(self.peer, role="admin")
        await self.call("PUT", "/groups/" + room + "/members", 403, json={"user_ids": []})
        self.as_user(self.owner, role="admin")
        await self.call("DELETE", "/groups/" + room + "/membership", 204)
        await self.call("GET", "/rooms/" + room, 404)
        self.as_user(self.peer)
        await self.call("PUT", "/groups/" + room + "/members", json={"user_ids": [self.late.id]})
        self.assertTrue((await self.call("GET", "/rooms")).json()[0]["can_manage"])

    async def test_department_assignment_controls_access_and_is_admin_only(self):
        dept = (await self.call("POST", "/departments", 201, json={"title": "Инженеры"})).json()
        await self.call("POST", "/departments", 409, json={"title": "Инженеры"})
        path = "/departments/" + dept["id"] + "/members"
        self.assertEqual((await self.call("GET", "/rooms")).json(), [])
        await self.call("PUT", path, json={"user_ids": [self.peer.id]})
        self.as_user(self.peer)
        rooms = (await self.call("GET", "/rooms")).json()
        self.assertEqual([(r["title"], r["kind"]) for r in rooms], [("Инженеры", "department")])
        room = rooms[0]["id"]
        await self.call("POST", "/rooms/" + room, 201, json={"body": "Выезд завтра"})
        await self.call("PUT", path, 403, json={"user_ids": [self.peer.id, self.late.id]})
        self.as_user(self.owner, role="admin")
        await self.call("PUT", path, json={"user_ids": [self.peer.id, self.late.id]})
        self.as_user(self.late)
        self.assertEqual((await self.call("GET", "/rooms/" + room)).json()["messages"], [])
        self.as_user(self.owner, role="admin")
        await self.call("PUT", path, json={"user_ids": [self.late.id]})
        self.as_user(self.peer)
        await self.call("GET", "/rooms/" + room, 404)


class TaskAccessTests(unittest.IsolatedAsyncioTestCase):
    async def test_access_forwards_identity_and_denies_rejected_tasks(self):
        from types import SimpleNamespace
        from fastapi import HTTPException
        from app.routers import message_rooms

        request = SimpleNamespace(headers={"authorization": "Bearer token"}, cookies={})
        user = SimpleNamespace(id="u")
        response = SimpleNamespace(status_code=200, json=lambda: {"title": "Task", "recipients": []})
        client = AsyncMock()
        client.get.return_value = response
        context = AsyncMock()
        context.__aenter__.return_value = client
        with patch.object(message_rooms, "require_modules", return_value=AsyncMock()), \
             patch("app.routers.workspaces.tasks_workspace_token", new=AsyncMock(return_value=("signed", "manager"))), \
             patch.object(message_rooms.httpx, "AsyncClient", return_value=context):
            result = await message_rooms.task_access(request, None, user, "card-id")
            self.assertEqual(result["title"], "Task")
            self.assertEqual(client.get.await_args.kwargs["headers"],
                             {"authorization": "Bearer token", "x-workspace-context": "signed"})
            response.status_code = 404
            with self.assertRaises(HTTPException) as denied:
                await message_rooms.task_access(request, None, user, "card-id")
            self.assertEqual(denied.exception.status_code, 404)
            response.status_code = 500
            with self.assertRaises(HTTPException) as unavailable:
                await message_rooms.task_access(request, None, user, "card-id")
            self.assertEqual(unavailable.exception.status_code, 503)

    async def test_notification_recipient_must_retain_task_access(self):
        from types import SimpleNamespace
        from app.routers import message_rooms

        db = AsyncMock()
        org = SimpleNamespace(id="org")
        membership = SimpleNamespace(role="manager")
        user = SimpleNamespace(id="u", org_id="a", modules=["board"])
        policy = SimpleNamespace(active_role="engineer")
        with patch("app.roles.legacy_role_from_membership", return_value="user"), \
             patch("app.routers.workspaces.current_workspace", new=AsyncMock(return_value=policy)), \
             patch("app.services.entitlements.materialize.entitled_module_keys", new=AsyncMock(return_value={"board"})), \
             patch("app.services.entitlements.materialize.modules_for_membership", new=AsyncMock(return_value=["board"])), \
             patch("app.session_context.project_device_context"):
            db.scalar.side_effect = [org, membership, org, membership]
            access = {"board_department": "engineering", "origin_department": "marketing"}
            self.assertTrue(await message_rooms._task_recipient_can_read(db, user, "a", access))
            policy.active_role = "manager"
            self.assertFalse(await message_rooms._task_recipient_can_read(db, user, "a", access))
