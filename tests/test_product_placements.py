import json
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import httpx
from tests.test_clients import ClientsCase
from app.models import PlatformSite, Product
from app.services.products_inventory import reconcile_inventory
from app.routers import products


class PlacementTests(ClientsCase):
    def test_integer_amounts_round_trip_as_canonical_json(self):
        from decimal import Decimal
        from app.services.product_placements import draft_payload, DraftRequest
        product = Product(name="Test", price=Decimal("278.00"), stock=Decimal("2.000"))
        body = DraftRequest(expected_revision=1)
        draft = draft_payload(product, {"id": "test"}, body)
        self.assertIs(type(draft["price"]), int)
        self.assertIs(type(draft["stock"]), int)
        product.price = Decimal("278.25")
        self.assertEqual(draft_payload(product, draft, body)["price"], 278.25)

    async def asyncSetUp(self):
        await super().asyncSetUp()
        self.actor = await self.w.add_user("author", workspace=None, modules=["products", "sites"])
        await self.w.add_user("only", workspace=None, modules=["products"])
        async with self.w.sessions.begin() as db:
            db.add(PlatformSite(org_id="wcb", site_key="shop", origins={}, name="Shop"))
        self.card = None
        self.archived = False
        self.writes = 0
        self.result = (await self.w.call("author", "POST", "/products", json={
            "code": "001", "name": "Chair", "price": "12.55", "stock": 0})).json()
        self.pid = self.result["id"]
        self.path = f"/products/{self.pid}/sites/shop/draft"
        self.body = dict(expected_revision=1, category="chairs", description="Local")
        self.base = "/products/sites/shop/migration-preview"
        self.enterContext(patch("app.services.product_placements.lock_inventory", AsyncMock()))
        self.enterContext(patch.object(products.settings, "catalog_directory_url", "http://sites.test"))
        client = httpx.AsyncClient
        self.enterContext(patch.object(httpx, "AsyncClient", side_effect=lambda **kw:
            client(transport=httpx.MockTransport(self.handle), **kw)))
        self.w.client.headers["Authorization"] = "Bearer test-session"

    def handle(self, request):
        self.assertEqual(request.headers["Authorization"], "Bearer test-session")
        path = request.url.path
        if path == "/api/v1/auth/me":
            return httpx.Response(200, json=dict(org_id="wcb", sub=self.actor.id))
        site = getattr(self, "site", "shop")
        self.assertTrue(path.startswith(f"/api/v1/sites/{site}/"))
        if path.endswith("/catalog/control/prepare-transfer"):
            self.assertEqual(json.loads(request.content), {"items": [{
                "entry_id": self.card["id"], "revision": self.card["current_revision"]["id"],
                "version": "v1"}]})
            self.mode = "off"
            return httpx.Response(200, json={"prepared": 1})
        if request.method == "POST":
            self.writes += 1
            body = json.loads(request.content)
            previous = self.card["current_revision"] if self.card else None
            self.assertEqual(body["base_revision_id"], previous["id"] if previous else None)
            rev = dict(number=self.writes, id=str(uuid4()), payload=body["payload"], created_by=self.actor.id)
            self.card = dict(id=self.card["id"] if self.card else str(uuid4()), current_revision=rev,
                             site_key=site, entry_key="product:" + body["payload"]["id"],
                             content_type="product", schema_version=1, website_visible=(self.card or {}).get("website_visible", False))
            return httpx.Response(200, json=rev)
        if path.endswith("/catalog/control"):
            return httpx.Response(200, json={"can_link": True, "items": {self.card["id"]: dict(
                revision=self.card["current_revision"]["id"], archived=self.archived,
                version="v2" if getattr(self, "mode", None) == "off" else "v1",
                mode=getattr(self, "mode", None))}})
        if path.endswith("/products"):
            return httpx.Response(200, json=[self.card])
        return httpx.Response(200, json=self.card) if self.card else httpx.Response(404)

    async def test_storefront_lifecycle(self):
        call = self.w.call
        self.assertEqual((await call("only", "POST", self.path, json=self.body)).status_code, 403)
        self.assertEqual((await call("author", "GET", self.base.replace("shop", "other"))).status_code, 404)
        preview = await call("author", "POST", self.path, json=self.body)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertFalse(preview.json()["applied"])
        self.assertEqual(self.writes, 0)
        created = await call("author", "POST", self.path, json=self.body | {"apply": True})
        self.assertEqual(created.status_code, 200, created.text)
        await self.w.add_user("sites_only", workspace=None, modules=["sites"])
        bindings = "/products/sites/shop/bindings"
        self.assertEqual((await call("only", "GET", bindings)).status_code, 403)
        self.assertFalse((await call("sites_only", "GET", bindings)).json()["can_edit"])
        detail = "/products/directory/" + self.pid
        self.assertEqual((await call("sites_only", "GET", detail)).status_code, 403)
        self.assertEqual((await call("author", "GET", detail)).json()["price"], "12.55")
        entry = self.card["id"]
        self.assertEqual((await call("author", "GET", bindings)).json()["items"][entry],
                         {"product_id": self.pid, "pending": False})
        item = self.card["current_revision"]["payload"]
        self.assertFalse(item["inStock"])
        self.assertNotIn("sbisId", item)
        self.assertEqual((await call("author", "GET", self.base)).json()["counts"], {"placed": 1})
        async with self.w.sessions.begin() as db:
            counts = await reconcile_inventory(db, "wcb", "shop", {
                self.card["id"]: {"code": self.card["entry_key"], "name": "Chair", "source_revision": 1}
            }, apply=True, archive_missing=True)
            self.assertEqual(counts["new"], 0)
        self.card["current_revision"]["id"] = str(uuid4())
        item["description"] = "Changed locally"
        path = "/products/" + self.pid
        await call("author", "PUT", path, json=dict(name="Chair", code="001", price=20, expected_revision=1))
        self.assertTrue((await call("author", "GET", bindings)).json()["items"][entry]["pending"])
        stale = await call("author", "POST", self.path, json=dict(
            apply=True, expected_revision=2, site_revision=created.json()["site_revision"]))
        self.assertEqual(stale.status_code, 409)
        check = (await call("author", "POST", self.path, json=dict(expected_revision=2))).json()
        self.assertEqual(list(check["changes"]), ["price"])
        updated = await call("author", "POST", self.path, json=dict(
            apply=True, expected_revision=2, site_revision=check["site_revision"]))
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertFalse((await call("author", "GET", bindings)).json()["items"][entry]["pending"])
        self.assertEqual(self.card["current_revision"]["payload"]["description"], "Changed locally")
        self.assertEqual(self.writes, 2)
        archive = path + "/archive"
        self.assertEqual((await call("author", "POST", archive, json={"expected_revision": 2})).status_code, 409)
        detach = path + "/sites/shop/placements/" + self.card["id"]
        self.assertEqual((await call("author", "DELETE", detach)).status_code, 409)
        self.archived = True
        self.assertEqual((await call("author", "DELETE", detach)).status_code, 200)
        self.assertEqual((await call("author", "POST", archive, json={"expected_revision": 2})).status_code, 200)

    async def test_migration_identity_and_duplicates(self):
        entry = str(uuid4())
        self.card = dict(id=entry, current_revision=dict(id=str(uuid4()), number=2,
                         payload=dict(id="001", name="Chair", sbisId="1")), site_key="shop",
                         entry_key="product:001", content_type="product", schema_version=1)
        async with self.w.sessions.begin() as db:
            imported = Product(org_id="wcb", source_site="shop", source_id=entry,
                               name="Chair", code="product:001", source_revision=2)
            db.add(imported)
        report = await self.w.call("author", "GET", self.base)
        row = report.json()["items"][0]
        self.assertEqual(row["product_id"], imported.id)
        self.assertEqual(row["status"], "review")
        self.assertEqual(set(row["reasons"]), {"duplicate_code", "sbis_cutover"})
        self.assertEqual(self.writes, 0)

    async def test_transfer_batch_requires_exact_set(self):
        self.actor = await self.w.add_user("admin", workspace=None, modules=["products", "sites"], role="admin")
        cards = []
        async with self.w.sessions.begin() as db:
            for code in ("desk", "lamp"):
                entry = str(uuid4())
                cards.append(dict(id=entry, current_revision=dict(id=str(uuid4()), number=3,
                    payload=dict(id=code, name=code, price=24)), site_key="shop", entry_key="product:"+code,
                    content_type="product", schema_version=1))
                db.add(Product(org_id="wcb", source_site="shop", source_id=entry,
                               name=code, code="product:"+code, source_revision=3))
        controls = {"can_link": True, "items": {c["id"]: dict(
            revision=c["current_revision"]["id"], version="v1") for c in cards}}

        async def read(client, path):
            return controls if path.endswith("/control") else cards

        self.enterContext(patch("app.services.product_placements.sites_api", side_effect=read))
        report = (await self.w.call("admin", "GET", self.base)).json()
        items = [{k: row[k] for k in ("entry_id", "product_id", "site_revision", "control_version")}
                 for row in report["items"]]
        path = "/products/sites/shop/migration/transfer"

        async def send(rows, user="admin"):
            return await self.w.call(user, "POST", path, json={"items": rows})

        self.assertEqual((await send(items, "author")).status_code, 403)
        self.assertEqual((await send(items[:1]*2)).status_code, 422)
        self.assertEqual((await send([])).status_code, 422)
        self.assertEqual((await send([items[0], items[1] | {"control_version": "old"}])).status_code, 409)
        self.assertEqual((await self.w.call("admin", "GET", self.base)).json()["counts"], {"candidate": 2})
        result = await send(items)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["transferred"], 2)
        self.assertEqual((await send(items)).status_code, 409)
        self.assertEqual((await self.w.call("admin", "GET", self.base)).json()["counts"], {"placed": 2})

    async def test_legacy_wcb_transfer(self):
        self.site = "worldcashbox"
        self.actor = await self.w.add_user("admin", workspace=None, modules=["products", "sites"], role="admin")
        entry = str(uuid4())
        payload = dict(id="desk", name="Desk", price=24, sbisId="old-code", stock=12,
                       stockUpdatedAt="2026-03-25", inStock=True, sales={"backorder": False})
        self.card = dict(id=entry, current_revision=dict(id=str(uuid4()), number=3, payload=payload),
                         site_key=self.site, entry_key="product:desk", content_type="product",
                         schema_version=1, website_visible=True)
        async with self.w.sessions.begin() as db:
            db.add(PlatformSite(org_id="wcb", site_key=self.site, origins={}, name="WCB"))
            imported = Product(org_id="wcb", source_site=self.site, source_id=entry, sbis_id="old-code",
                               name="Desk", code="product:desk", source_revision=3)
            db.add(imported)
        path = "/products/sites/worldcashbox/transfer"
        command = dict(product_id=imported.id, entry_id=entry, site_revision=self.card["current_revision"]["id"])
        for self.mode in (None, "stock", "review"):
            self.assertEqual((await self.w.call("admin", "POST", path, json=command)).status_code, 409)
        base = "/products/sites/worldcashbox/migration"
        preview = (await self.w.call("admin", "GET", base + "-preview")).json()
        self.assertTrue(preview["items"][0]["can_prepare"])
        batch = {"items": [dict(**command, control_version="v1")]}
        result = await self.w.call("admin", "POST", base + "/prepare", json=batch)
        self.assertEqual(result.json(), {"prepared": 1})
        self.assertEqual((await self.w.call("admin", "POST", base + "/transfer", json=batch)).status_code, 409)
        result = await self.w.call("admin", "POST", path, json=command)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.writes, 0)
        async with self.w.sessions() as db:
            row = await db.get(Product, imported.id)
            self.assertEqual((row.exchange_mode, row.sbis_id, row.stock, row.price), ("off", None, None, 24))
        draft = f"/products/{imported.id}/sites/worldcashbox/draft"
        body = dict(expected_revision=4, site_revision=command["site_revision"], apply=True)
        self.mode = "stock"
        self.assertEqual((await self.w.call("admin", "POST", draft, json=body)).status_code, 409)
        self.mode = "off"
        result = await self.w.call("admin", "POST", draft, json=body)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertTrue(self.card["website_visible"])
        self.assertEqual(self.card["current_revision"]["payload"],
                         {k: v for k, v in payload.items() if k not in ("stock", "stockUpdatedAt", "inStock")})

    async def test_transfer_keeps_identity(self):
        self.actor = await self.w.add_user("admin", workspace=None, modules=["products", "sites"], role="admin")
        entry = str(uuid4())
        self.card = dict(id=entry, current_revision=dict(id=str(uuid4()), number=3,
                         payload=dict(id="desk", name="Desk", price=24, description="Site only")),
                         site_key="shop", entry_key="product:desk", content_type="product", schema_version=1)
        async with self.w.sessions.begin() as db:
            imported = Product(org_id="wcb", source_site="shop", source_id=entry,
                               name="Desk", code="product:desk", source_revision=3)
            db.add(imported)
        row = (await self.w.call("admin", "GET", self.base)).json()["items"][0]
        self.assertEqual(row["status"], "candidate")
        command = {k: row[k] for k in ("product_id", "entry_id", "site_revision")}
        path = "/products/sites/shop/transfer"
        stale = await self.w.call("admin", "POST", path, json=command | dict(site_revision=str(uuid4())))
        self.assertEqual(stale.status_code, 409)
        result = await self.w.call("admin", "POST", path, json=command)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["product_id"], imported.id)
        self.assertEqual((await self.w.call("admin", "POST", path, json=command)).status_code, 409)
        async with self.w.sessions.begin() as db:
            item = await db.get(Product, imported.id)
            self.assertEqual((item.local_revision, item.price, item.code), (4, 24, "desk"))
            counts = await reconcile_inventory(db, "wcb", "shop", {
                entry: {"code": "product:desk", "name": "Overwritten", "source_revision": 5}
            }, apply=True, archive_missing=True)
            self.assertEqual((counts["new"], counts["updated"], item.name), (0, 0, "Desk"))
        self.assertEqual(self.writes, 0)

    async def test_interrupted_first_write(self):
        self.card = dict(id=str(uuid4()), site_key="shop", content_type="product", schema_version=1,
                         website_visible=False, entry_key="product:office-" + self.pid,
                         current_revision=dict(id=str(uuid4()), number=1, created_by=self.actor.id, payload={
                             "name": "Chair", "id": "office-" + self.pid, "category": "chairs",
                             "description": "Local", "features": [], "gallery": [], "stock": 0,
                             "price": 12.55, "inStock": False}))
        async with self.w.sessions.begin() as db:
            counts = await reconcile_inventory(db, "wcb", "shop", {
                self.card["id"]: {"code": self.card["entry_key"], "name": "Chair", "source_revision": 1}
            }, apply=True, archive_missing=True)
            self.assertEqual(counts["unresolved"], 1)
        preview = (await self.w.call("author", "POST", self.path, json=self.body)).json()
        command = dict(apply=True, recover_entry=preview["recover_entry"], site_revision=preview["site_revision"])
        result = await self.w.call("author", "POST", self.path, json=self.body | command)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(self.writes, 0)
