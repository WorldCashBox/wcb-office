"""Exercise the real importer against isolated tables, never the Office database."""

import asyncio
import inspect
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

import httpx
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import baobab_worker
from app.desk import db as desk_db
from app.desk.base import Base
from app.desk.models import CrmRecord, Message, Organization
from app.desk.routers import saby_history
from app.desk.services import agent_runtime, baobab, baobab_sync as sync, saby_api
from app.services.sync_http import sync_tls_context
from tests.support.disposable_db import assert_disposable_database_url


class SyncTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.getenv("SYNC_TEST_DATABASE_URL")
        if url:
            assert_disposable_database_url(url)
            self.schema = "workers_" + uuid4().hex
            self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": self.schema}})
        else:
            self.schema = None
            self.engine = create_async_engine("sqlite+aiosqlite://")
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as conn:
            if self.schema:
                await conn.execute(text(f"CREATE SCHEMA {self.schema}"))
            await conn.run_sync(Base.metadata.create_all)
        if self.schema:
            self.addAsyncCleanup(self.drop_schema)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        self.now = datetime.now(timezone.utc).isoformat()
        self.start = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        async with self.sessions() as db:
            db.add(Organization(id="org", name="Test", slug="test", settings={
                "baobab": {"mediaFix": "4", "cursor": self.start},
            }))
            await db.commit()
        self.enterContext(patch.object(baobab, "credentials", return_value=("https://test.invalid", "fake")))
        self.enterContext(patch.object(baobab, "list_channels", return_value=[
            {"id": "c", "transport": "whatsapp", "status": "connected"},
        ]))
        self.chat = {"kind": "dialog", "channelId": "c", "id": "d", "lastMessageAt": self.now}
        self.chats = self.enterContext(patch.object(baobab, "list_chats", return_value=[self.chat]))
        self.item = {"id": "m", "text": "test", "direction": "in", "createdAt": self.now}
        self.messages = self.enterContext(patch.object(baobab, "list_messages", return_value=[self.item]))
        self.agent = self.enterContext(patch.object(agent_runtime, "schedule_conversation_turn"))

    async def drop_schema(self):
        async with self.engine.begin() as conn:
            await conn.execute(text(f"DROP SCHEMA {self.schema} CASCADE"))

    async def pull(self):
        async with self.sessions() as db:
            org = await db.get(Organization, "org")
            if self.schema:
                return await sync.sync_org(db, org)
            return await sync._sync_locked(db, org, None)

    async def state(self):
        async with self.sessions() as db:
            org = await db.get(Organization, "org")
            return (org.settings["baobab"]["cursor"], await db.scalar(select(func.count(Message.id))),
                    await db.scalar(select(func.count(CrmRecord.id))))

    async def test_replay_after_commit_and_timeout(self):
        self.chats.return_value = [self.chat, dict(self.chat, id="second")]
        self.messages.side_effect = [[self.item], httpx.ReadTimeout("timeout")]
        with self.assertRaises(httpx.ReadTimeout):
            await self.pull()
        self.assertEqual(await self.state(), (self.start, 1, 1))
        self.messages.side_effect = [[self.item], []]
        self.assertEqual((await self.pull())["imported"], 0)
        self.assertEqual(await self.state(), (self.now, 1, 1))
        self.agent.assert_called_once()

    async def test_interruption_inside_ingest(self):
        original = sync.ingest_user_message

        async def fail_after_commit(*args, **kwargs):
            await original(*args, **kwargs)
            raise asyncio.CancelledError

        with patch.object(sync, "ingest_user_message", fail_after_commit):
            with self.assertRaises(asyncio.CancelledError):
                await self.pull()
        self.assertEqual(await self.state(), (self.start, 1, 1))
        await self.pull()
        self.agent.assert_called_once()

    async def test_cursor_equality_attachments_echo_and_backfill(self):
        async with self.sessions() as db:
            org = await db.get(Organization, "org")
            org.settings = {"baobab": {"cursor": self.start}}
            await db.commit()
        self.item.update(direction="out", text="ok")
        self.messages.return_value = [self.item, dict(self.item, direction="in", id="in")]
        self.assertEqual((await self.pull())["imported"], 2)
        self.agent.assert_not_called()
        self.item.update(authorName="Operator", attachments=[{"url": "/photo", "kind": "image"}])
        self.messages.return_value = [self.item, dict(self.item, id="echo")]
        await self.pull()
        async with self.sessions() as db:
            row = await db.scalar(select(Message).where(Message.meta["baobabMessageId"].as_string() == "m"))
            self.assertEqual(row.meta["who"], "Operator")
            self.assertEqual(row.meta["files"][0]["url"], "https://test.invalid/photo")
            self.assertEqual(await db.scalar(select(func.count(Message.id))), 2)

    @unittest.skipUnless(os.getenv("SYNC_TEST_DATABASE_URL"), "requires disposable PostgreSQL")
    async def test_org_lock_survives_commits_and_is_released_on_cancel(self):
        entered = asyncio.Event()

        async def wait(*args, **kwargs):
            entered.set()
            await asyncio.Event().wait()

        self.messages.side_effect = wait
        active = asyncio.create_task(self.pull())
        try:
            await asyncio.wait_for(entered.wait(), 10)
            with self.assertRaises(baobab.BaobabError) as busy:
                await asyncio.wait_for(self.pull(), 3)
            self.assertEqual(busy.exception.status, 503)
        finally:
            active.cancel()
            await asyncio.gather(active, return_exceptions=True)
        self.messages.side_effect = None
        self.assertEqual((await self.pull())["imported"], 1)

    async def test_backoff_is_per_org_and_capped(self):
        async with self.sessions() as db:
            db.add(Organization(id="org2", name="Test 2", slug="test2"))
            await db.commit()
        calls = []
        clock = 0

        async def tick(seconds):
            nonlocal clock
            clock += seconds
            if clock > 640:
                raise asyncio.CancelledError

        async def pull(db, org):
            calls.append((org.id, clock))
            if org.id == "org":
                raise httpx.ReadTimeout("timeout")
            return {"imported": 0}

        with (patch.object(desk_db, "SessionLocal", self.sessions), patch.object(sync, "sync_org", pull),
              patch.object(sync, "asyncio") as timer):
            timer.get_running_loop.return_value.time.side_effect = lambda: clock
            timer.sleep = tick
            with self.assertRaises(asyncio.CancelledError):
                await sync.run_forever()
        self.assertEqual([t for org, t in calls if org == "org"], [0, 40, 120, 280, 580])
        self.assertEqual([t for org, t in calls if org == "org2"], list(range(0, 641, 20)))

    async def test_saby_checkpoint_survives_interrupted_fetch(self):
        clients = [{"inn": "1000000000"}, {"inn": "2000000000"}]
        with (patch.object(saby_history, "SessionLocal", self.sessions),
              patch.object(saby_api, "is_configured", return_value=True),
              patch.object(saby_api, "auth_mode", return_value="test"),
              patch.object(saby_api, "fetch_client_history", side_effect=[{}, asyncio.CancelledError, {}]) as fetch,
              patch.object(saby_history, "load_bulk_list", return_value=clients),
              patch("app.services.engineering_saby.spawn_jobs_from_history_diff"),
              patch("app.services.saby_deal_sync.attach_posted_documents")):
            with self.assertRaises(asyncio.CancelledError):
                await saby_history._sync_all_worker("org", with_messages=False, limit=None, automatic=True)
            await saby_history._sync_all_worker("org", with_messages=False, limit=None, automatic=True)
            self.assertEqual([call.args[0] for call in fetch.await_args_list],
                             ["1000000000", "2000000000", "2000000000"])
            async with self.sessions() as db:
                row = await saby_history._get_record(db, "org", "_sync_all")
                self.assertEqual((row.payload["status"], row.payload["ok"]), ("done", 2))

    async def test_interrupted_saby_status_preserves_checkpoint(self):
        auth = SimpleNamespace(org=SimpleNamespace(id="org"))
        row = SimpleNamespace(payload={"status": "running", "done": 8, "total": 8891, "auto": True})
        with patch.object(saby_history, "_get_record", return_value=row), patch.object(saby_history, "_sync_task", None):
            status = await saby_history.sync_all_status(auth, None)
        self.assertFalse(status["running"])
        self.assertEqual(status["progress"]["status"], "error")
        self.assertIn("8 из 8891", status["progress"]["error"])
        self.assertEqual(row.payload["status"], "running")

    async def test_polls_share_tls_but_close_separate_clients(self):
        with patch.object(httpx, "AsyncClient", wraps=httpx.AsyncClient) as clients:
            await self.pull()
            await self.pull()
        self.assertEqual(clients.call_count, 2)
        for call in clients.call_args_list:
            self.assertIs(call.kwargs["verify"], sync_tls_context())
        first, second = [call.kwargs["client"] for call in self.chats.await_args_list]
        self.assertIsNot(first, second)
        self.assertTrue(first.is_closed and second.is_closed)

    async def test_organization_batch_is_bounded(self):
        self.chats.return_value = [dict(self.chat, id=str(i)) for i in range(45)]
        self.messages.return_value = []
        await self.pull()
        self.assertEqual(self.messages.await_count, 40)

    async def test_saby_resume_and_batching(self):
        clients = [{"inn": str(1000000000 + i)} for i in range(5)]
        seen = []

        async def batch(org_id, inns, progress, with_messages):
            seen.append(inns)
            progress.update(last_completed=inns[-1], done=progress["done"] + len(inns))
            await saby_history._write_progress(org_id, progress)
            if len(seen) == 1:
                raise asyncio.CancelledError

        with (patch.object(saby_history, "SessionLocal", self.sessions),
              patch.object(saby_history, "_BATCH_SIZE", 2),
              patch.object(saby_history, "_sync_batch", batch),
              patch.object(saby_api, "is_configured", return_value=True),
              patch.object(saby_history, "load_bulk_list", return_value=clients),
              patch.object(saby_history, "asyncio") as timer):
            timer.sleep = AsyncMock()
            with self.assertRaises(asyncio.CancelledError):
                await saby_history._sync_all_worker("org", with_messages=False, limit=None, automatic=True)
            clients.reverse()
            await saby_history._sync_all_worker("org", with_messages=False, limit=None, automatic=True)
        self.assertEqual([len(x) for x in seen], [2, 2, 1])
        self.assertEqual(sum(seen, []), sorted(row["inn"] for row in clients))


class LifecycleTests(unittest.IsolatedAsyncioTestCase):
    async def test_no_polling_in_api_and_shutdown(self):
        from app.main import lifespan

        self.assertNotIn("baobab", inspect.getsource(lifespan))
        started = asyncio.Event()
        stopped = asyncio.Event()

        async def poll():
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        with patch.object(sync, "run_forever", poll), patch.object(baobab_worker, "engine") as engine:
            engine.dispose = AsyncMock()
            worker = asyncio.create_task(baobab_worker.main())
            await asyncio.wait_for(started.wait(), 5)
            worker.cancel()
            await asyncio.wait_for(worker, 5)
            self.assertTrue(stopped.is_set())
            engine.dispose.assert_awaited_once()

    async def test_response_bound(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, content=b"[]" * 8))) as client:
            with patch.object(baobab, "_MAX_SYNC_BYTES", 10), self.assertRaises(baobab.BaobabError):
                await baobab._get("https://test.invalid", "fake", "/chats", client)

    async def test_saby_reuses_client_and_closes_it(self):
        with patch.object(saby_api, "_ensure_auth", AsyncMock(return_value={})):
            async with saby_api.rpc_session() as client:
                with patch.object(client, "post", return_value=httpx.Response(200, json={"result": 1})) as post:
                    for _ in range(3):
                        self.assertEqual(await saby_api.rpc("test"), 1)
                    self.assertEqual(post.await_count, 3)
            self.assertTrue(client.is_closed)
            self.assertIsNone(saby_api._rpc_client.get())
