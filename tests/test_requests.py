from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import json
from datetime import datetime, UTC
from app.import_requests import reconcile
from fastapi import HTTPException

from tests.test_clients import ClientsCase
from app.config import settings
from app.models import PlatformSite


class InboxTests(ClientsCase):
    async def asyncSetUp(self):
        await super().asyncSetUp()
        await self.w.add_user(
            "operator", workspace="manager", modules=["requests", "clients", "board", "products"]
        )
        await self.w.add_user("other", org="other", workspace=None, modules=["requests"])
        self.body = dict(name="Test", phone="123", comment="Repair")
        created = await self.w.call("operator", "POST", "/requests", json=self.body)
        self.assertEqual(created.status_code, 201, created.text)
        self.path = "/requests/manual/" + created.json()["id"]
        self.version = dict(previous="new", revision=1)
        self.transfer = dict(**self.version, title="Repair", department="engineering")

    async def test_access(self):
        self.assertEqual((await self.w.call("anna", "GET", "/requests")).status_code, 403)
        self.assertEqual((await self.w.call("other", "GET", "/requests/manual")).json()["items"], [])
        self.assertEqual(
            (
                await self.w.call("other", "PATCH", self.path, json=dict(**self.version, status="done"))
            ).status_code,
            404,
        )
        self.assertEqual((await self.w.call("operator", "GET", "/requests/site-shop")).status_code, 200)
        unread = await self.w.call("operator", "GET", "/requests/unread-count")
        self.assertEqual(unread.status_code, 200, unread.text)
        self.assertGreaterEqual(unread.json()["count"], 1)
        self.assertEqual((await self.w.call("anna", "GET", "/requests/unread-count")).status_code, 403)
        self.assertEqual(
            (await self.w.call("other", "POST", self.path + "/task", json=self.transfer)).status_code, 403
        )

    async def test_links_and_revision(self):
        client = await self.make("operator")
        foreign = await self.make("zoe")

        async def edit(**fields):
            return await self.w.call("operator", "PATCH", self.path, json={**self.version, **fields})

        self.assertEqual((await edit(client_id=foreign["id"])).status_code, 404)
        self.assertEqual((await edit(client_id=client["id"])).status_code, 200)
        self.assertEqual((await edit(status="done")).status_code, 409)
        product = await self.w.call("operator", "POST", "/products", json={"name": "Test", "code": "ABC"})
        self.assertEqual((await edit(product_id=product.json()["id"], revision=2)).status_code, 200)
        row = (await self.w.call("operator", "GET", "/requests/manual")).json()["items"][0]
        self.assertEqual(row["client"]["name"], client["name"])
        self.assertEqual(row["product"]["name"], "Test")

    async def task(self, db, user, action, fields, model):
        self.assertIn("Repair", fields["description"])
        return SimpleNamespace(id=fields["task_id"], department=fields["department"])

    async def test_handoff(self):
        with patch("app.routers.requests.call_tasks", side_effect=[HTTPException(503)]) as create:

            async def submit():
                return await self.w.call("operator", "POST", self.path + "/task", json=self.transfer)

            self.assertEqual((await submit()).status_code, 503)
            create.side_effect = self.task
            self.assertEqual((await submit()).status_code, 200)
            self.assertEqual((await submit()).status_code, 409)
            self.assertEqual(create.call_count, 2)
            self.assertEqual(*[c.args[3]["task_id"] for c in create.call_args_list])
        row = (await self.w.call("operator", "GET", "/requests/manual")).json()["items"][0]
        self.assertEqual(row["status"], "done")
        self.assertEqual(row["task"]["department"], "engineering")

    async def test_digital_contact(self):
        token = "d" * 40
        self.enterContext(patch.object(settings, "request_ingest_tokens", {"wcb": {"digital": token}}))
        async with self.w.sessions.begin() as db:
            db.add(PlatformSite(org_id="wcb", site_key="digital", origins={}, name="Digital"))
        data = dict(name="Test", city="", phone="", formType="request", external_id=str(uuid4()), consent=None)

        async def post():
            return await self.w.client.post(
                "/api/v1/requests/ingest/digital",
                json=data,
                headers={"Authorization": "Bearer " + token, "X-Request-Org": "wcb"},
            )

        self.assertEqual((await post()).status_code, 422)
        data["email"] = "test@example.org"
        self.assertTrue((await post()).json()["created"])
        self.assertFalse((await post()).json()["created"])

    async def test_site_delivery_and_manager_access(self):
        token = "a" * 40
        self.enterContext(
            patch.object(settings, "request_ingest_tokens", {"wcb": {"shop": token, "second": "b" * 40}})
        )
        async with self.w.sessions.begin() as db:
            for site in ("shop", "second"):
                db.add(PlatformSite(org_id="wcb", site_key=site, origins={}, name=site))
        body = dict(
            **self.body,
            city="",
            external_id=str(uuid4()),
            conversationId=str(uuid4()),
            formType="request",
            consent=True,
        )

        async def send(key="shop", auth=token, org="wcb", **change):
            return await self.w.client.post(
                "/api/v1/requests/ingest/" + key,
                json={**body, **change},
                headers={"Authorization": "Bearer " + auth, "X-Request-Org": org},
            )

        self.assertEqual((await send("second")).status_code, 401)
        self.assertEqual((await send(org="other")).status_code, 403)
        self.assertEqual((await send(org="")).status_code, 403)
        self.assertEqual((await send(consent=None)).status_code, 422)
        self.assertEqual((await send(consent=False)).status_code, 422)
        self.assertEqual((await send(auth="invalid")).status_code, 401)
        original = (await send()).json()
        self.assertTrue(original["created"])
        self.assertEqual((await send(comment="changed")).status_code, 409)
        self.assertTrue((await send("second", "b" * 40)).json()["created"])
        self.assertEqual((await self.w.call("other", "GET", "/requests/sites")).json()["items"], [])

        async def listing(path):
            return (await self.w.call("operator", "GET", "/requests/" + path)).json()["items"]

        self.assertEqual(len(await listing("all")), 3)
        self.assertEqual(len(await listing("sites")), 2)
        row = (await listing("site-shop"))[0]
        self.assertEqual(row["payload"]["conversationId"], body["conversationId"])
        path = "/requests/site-shop/" + original["id"]
        changed = await self.w.call("operator", "PATCH", path, json=dict(**self.version, status="working"))
        self.assertEqual(changed.status_code, 200)
        self.assertFalse((await send()).json()["created"])
        self.assertEqual((await listing("sites?status=working"))[0]["id"], row["id"])
        with patch("app.routers.requests.call_tasks", side_effect=self.task):
            r = await self.w.call(
                "operator",
                "POST",
                path + "/task",
                json={**self.transfer, "revision": 2, "previous": "working"},
            )
            self.assertEqual(r.status_code, 200)
        self.assertEqual((await listing("site-shop"))[0]["status"], "done")
        await self.w.add_user("cms", workspace=None, role="admin", modules=["requests", "sites"])
        names = await self.w.call(
            "cms", "GET", "/requests/site-shop/conversation-names?ids=" + body["conversationId"]
        )
        self.assertEqual(names.json(), {body["conversationId"]: body["name"]})

    async def test_import_history(self):
        async with self.w.sessions.begin() as db:
            site = PlatformSite(org_id="wcb", site_key="shop", origins={}, name="Shop")
            db.add(site)
            await db.flush()
            registry = site.id
        lead = dict(
            id=str(uuid4()),
            external_id=str(uuid4()),
            created_at=datetime.now(UTC),
            status="done",
            payload=json.dumps(self.body),
        )
        event = dict(
            id=str(uuid4()),
            entity_id=lead["id"],
            action="lead.status.done",
            created_at=lead["created_at"],
            result="success",
            actor_sub="123",
            metadata="{}",
            request_id="abc",
        )

        async def records(item):
            yield item

        async def run(apply=False):
            async with self.w.sessions.begin() as db:
                return await reconcile(db, "wcb", "shop", registry, records(lead), records(event), apply)

        self.assertEqual((await run())["missing"], 1)
        self.assertEqual((await run(True))["history_missing"], 1)
        self.assertEqual((await run(True))["matched"], 1)
        self.assertEqual((await run())["history_matched"], 1)
        lead["status"] = "new"
        with self.assertRaises(ValueError):
            await run(True)
