"""Verify product links through the normal Clients and Tasks-facing API routes."""

import json
from datetime import UTC, datetime
from uuid import uuid4

from tests.test_clients import ClientsCase
from app.models import Product
from app.services.products_inventory import load_inventory, reconcile_inventory


class ProductLinksTests(ClientsCase):
    async def test_retail_rows_keep_missing_values_and_skip_sites(self):
        await self.w.add_user("owner", workspace=None, modules=["products"])
        call = self.w.call
        imported = await self.product()
        async with self.w.sessions.begin() as db:
            (await db.get(Product, imported)).sbis_id = "77"
        created = await call("owner", "POST", "/products", json=dict(
            name="Сканер", code="SCAN", stock="5.125", sbis_id="42", exchange_mode="price_stock"))
        route = "/products/exchange/sbis"
        preview = route + "/retail-preview"
        data = {"items": [{"id": 42, "cost": "1 234,50", "name": "Другое", "balance": ""},
                          {"id": 77, "balance": 0}]}
        self.assertEqual((await call("owner", "POST", preview, json=data | {"apply": True})).status_code, 422)
        result = await call("owner", "POST", preview, json=data)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["items"][1]["status"], "unmatched")
        changes = result.json()["proposed_items"]
        self.assertEqual(changes, [dict(product_id=created.json()["id"], sbis_id="42",
                                        expected_revision=1, price="1234.50")])
        applied = await call("owner", "POST", route, json=dict(apply=True, items=changes))
        self.assertEqual(applied.json()["updated"], 1)
        item = (await call("owner", "GET", "/products/directory?q=SCAN")).json()["items"][0]
        self.assertEqual((item["name"], item["stock"], item["price"]), ("Сканер", "5.125", "1234.50"))
        for cost in ("bad", "", "-1"):
            bad = {"items": [{"id": 42, "cost": cost}]}
            self.assertEqual((await call("owner", "POST", preview, json=bad)).status_code, 422)

    async def test_exchange_preview_and_atomic_apply(self):
        call = self.w.call
        await self.w.add_user("owner", workspace=None, modules=["products"])
        await self.w.add_user("foreign", org="other", workspace=None, modules=["products"])
        await self.w.add_user("viewer", workspace=None, modules=["products"], role="viewer")
        route = "/products/exchange/sbis"
        common = dict(name="Касса", price="10.25", stock="1.125", specifications={"Цвет": "Белый"})

        async def create(key, mode, user="owner"):
            result = await call(user, "POST", "/products", json=dict(
                **common, code=key, sbis_id=key, exchange_mode=mode))
            self.assertEqual(result.status_code, 201, result.text)
            return result.json()

        first = await create("1", "stock")
        second = await create("2", "price_stock")
        await create("3", "off")
        await create("1", "price_stock", "foreign")
        duplicate = await call("owner", "POST", "/products", json=dict(**common, code="4", sbis_id="1"))
        self.assertEqual(duplicate.status_code, 409)
        batch = [dict(sbis_id=k, stock=0, price="23.45") for k in ("1", "2", "3", "4")]
        for user in ("anna", "viewer"):
            self.assertEqual((await call(user, "POST", route, json={"items": batch})).status_code, 403)
        self.assertEqual((await call("anna", "GET", "/products/directory")).status_code, 403)
        self.assertNotIn("price", (await call("anna", "GET", "/products/" + first["id"])).json())
        preview = await call("owner", "POST", route, json={"items": batch})
        self.assertEqual(preview.status_code, 200, preview.text)
        rows = preview.json()["items"]
        self.assertEqual([x["status"] for x in rows], ["changed", "changed", "disabled", "unmatched"])
        self.assertEqual(rows[0]["changes"], {"stock": "0"})
        self.assertEqual(rows[1]["before"], {"stock": "1.125", "price": "10.25"})
        items = [dict(item, product_id=p["id"], expected_revision=1) for item, p in zip(batch, [first, second])]
        for invalid in [batch, items * 2, [dict(items[0], price="-1")]]:
            self.assertEqual((await call("owner", "POST", route, json=dict(apply=True, items=invalid))).status_code, 422)
        stale = [items[0], dict(items[1], expected_revision=2)]
        self.assertEqual((await call("owner", "POST", route, json=dict(apply=True, items=stale))).status_code, 409)
        applied = await call("owner", "POST", route, json=dict(apply=True, items=items))
        self.assertEqual(applied.json()["updated"], 2)
        self.assertEqual((await call("owner", "POST", route, json=dict(apply=True, items=items))).status_code, 409)
        page = (await call("viewer", "GET", "/products/directory")).json()
        by_code = {p["code"]: p for p in page["items"]}
        self.assertEqual(by_code["1"]["price"], "10.25")
        self.assertEqual(by_code["2"]["price"], "23.45")
        self.assertEqual(by_code["2"]["stock"], "0.000")
        self.assertEqual(by_code["2"]["specifications"], common["specifications"])
        self.assertEqual(by_code["3"]["local_revision"], 1)
        other = (await call("foreign", "GET", "/products/directory")).json()["items"][0]
        self.assertEqual(other["stock"], "1.125")

    async def test_product_details_validation_and_legacy_edit(self):
        await self.w.add_user("owner", workspace=None, modules=["products"])
        call = self.w.call
        base = dict(code="a", name="A")
        for invalid in [dict(stock="0.1234"), dict(price="0.001"), dict(exchange_mode="stock"),
                        dict(specifications={" ": "test"}), dict(price="-20")]:
            response = await call("owner", "POST", "/products", json=base | invalid)
            self.assertEqual(response.status_code, 422, response.text)
        created = (await call("owner", "POST", "/products", json=dict(**base, price="0", stock=None))).json()
        path = "/products/" + created["id"]
        saved = await call("owner", "PUT", path, json=dict(**base, expected_revision=1))
        self.assertEqual(saved.json()["price"], "0.00")
        self.assertIsNone(saved.json()["stock"])

    async def test_standalone_catalog(self):
        await self.w.add_user("owner", org="other", workspace=None, modules=["products"])
        await self.w.add_user("read", org="other", workspace=None, modules=["products"], role="viewer")
        await self.w.add_user("editor", workspace=None, modules=["products"])
        call = self.w.call
        fields = {"code": " R-1 ", "name": "Кресло", "variant": "Синий"}
        for user in ("anna", "read"):
            self.assertEqual((await call(user, "POST", "/products", json=fields)).status_code, 403)
        for extra in ({"org_id": "wcb"}, {"source_site": "test"}, {"code": " "}):
            self.assertEqual((await call("owner", "POST", "/products", json=fields | extra)).status_code, 422)
        created = await call("owner", "POST", "/products", json=fields)
        self.assertEqual(created.status_code, 201, created.text)
        row = created.json()
        self.assertEqual((row["code"], row["local_revision"]), ("R-1", 1))
        path = "/products/" + row["id"]
        client = await self.make(user="zoe")
        equipment = f"/clients/{client['id']}/equipment"
        attached = await call("zoe", "POST", equipment, json={"name": "Кресло", "product_id": row["id"]})
        self.assertEqual(attached.status_code, 201, attached.text)
        self.assertEqual((await call("owner", "POST", "/products", json=fields | {"code": "r-1"})).status_code, 409)
        self.assertEqual((await call("editor", "POST", "/products", json=fields)).status_code, 201)
        async with self.w.sessions.begin() as db:
            await reconcile_inventory(db, "other", "shop", {}, apply=True, archive_missing=True)
        edit = fields | {"expected_revision": 1, "name": "Стул"}
        self.assertEqual((await call("editor", "PUT", path, json=edit)).status_code, 404)
        self.assertEqual((await call("read", "PUT", path, json=edit)).status_code, 403)
        saved = await call("owner", "PUT", path, json=edit)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["id"], row["id"])
        self.assertEqual((await call("owner", "PUT", path, json=edit)).status_code, 409)
        result = await call("zoe", "POST", "/products/task-link-check", json={"productId": row["id"]})
        self.assertEqual(result.json()["label"], "Стул / Синий")
        archive = path + "/archive"
        self.assertEqual((await call("owner", "POST", archive, json={"expected_revision": 1})).status_code, 409)
        self.assertEqual((await call("owner", "POST", archive, json={"expected_revision": 2})).status_code, 200)
        self.assertEqual((await call("owner", "GET", path)).status_code, 404)
        linked = (await call("zoe", "GET", equipment)).json()[0]
        self.assertEqual((linked["product_id"], linked["product_name"]), (row["id"], "Стул / Синий"))
        imported = "/products/" + await self.product()
        self.assertEqual((await call("editor", "PUT", imported, json=edit)).status_code, 409)
        self.assertEqual((await call("editor", "POST", imported + "/archive", json={"expected_revision": 1})).status_code, 409)

    async def product(self, org="wcb", archived=False):
        async with self.w.sessions.begin() as db:
            row = Product(
                org_id=org,
                source_site="worldcashbox",
                source_id=str(uuid4()),
                name="АТОЛ 30Ф",
                code="ATOL-30F",
                variant="USB",
                archived_at=datetime.now(UTC) if archived else None,
            )
            db.add(row)
        return row.id

    async def test_search_and_new_links_are_scoped_to_active_products(self):
        product = await self.product()
        foreign = await self.product("other")
        archived = await self.product(archived=True)
        results = await self.w.call("eugene", "GET", "/products?q=атол+USB")
        self.assertEqual(results.status_code, 200, results.text)
        self.assertEqual([row["id"] for row in results.json()["items"]], [product])
        client = await self.make()
        path = f"/clients/{client['id']}/equipment"
        for unavailable in (foreign, archived):
            rejected = await self.w.call(
                "anna", "POST", path, json={"name": "Касса", "product_id": unavailable}
            )
            self.assertEqual(rejected.status_code, 404)
        created = await self.w.call(
            "anna", "POST", path, json={"name": "Касса", "product_id": product}
        )
        self.assertEqual(created.status_code, 201, created.text)
        self.assertEqual(created.json()["product_id"], product)
        check = await self.w.call(
            "eugene", "POST", "/products/task-link-check", json={"productId": product}
        )
        self.assertEqual(
            check.json(),
            {"productId": product, "equipmentId": None, "label": "АТОЛ 30Ф / USB"},
        )
        async with self.w.sessions.begin() as db:
            (await db.get(Product, product)).archived_at = datetime.now(UTC)
        row = (await self.w.call("anna", "GET", path)).json()[0]
        self.assertEqual(row["product_id"], product)
        self.assertEqual(row["product_name"], "АТОЛ 30Ф / USB")
        detached = await self.w.call(
            "anna", "PATCH", f"{path}/{created.json()['id']}", json={"product_id": None}
        )
        self.assertIsNone(detached.json()["product_id"])

    async def test_equipment_match_requires_client_access_or_assigned_task(self):
        client = await self.make()
        another = await self.make(name="Другой клиент", inn="7707083894")
        product = await self.product()
        created = await self.w.call(
            "anna",
            "POST",
            f"/clients/{client['id']}/equipment",
            json={
                "name": "Касса клиента",
                "serial_number": "SN-123",
                "product_id": product,
            },
        )
        equipment = created.json()["id"]
        self.w.cards["repair"] = {
            "org": "wcb",
            "client_id": client["id"],
            "assignees": {self.w.users["eugene"].id},
        }
        path = "/products/task-link-check"
        selection = {"clientId": client["id"], "equipmentId": equipment}
        self.assertEqual(
            (await self.w.call("eugene", "POST", path, json=selection)).status_code, 404
        )
        result = await self.w.call(
            "eugene", "POST", path, json={**selection, "taskId": "repair"}
        )
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(
            result.json(),
            {
                "productId": product,
                "equipmentId": equipment,
                "label": "Оборудование клиента",
            },
        )
        mismatched = await self.w.call(
            "anna", "POST", path, json={**selection, "clientId": another["id"]}
        )
        self.assertEqual(mismatched.status_code, 404)
        self.assertEqual(
            (
                await self.w.call(
                    "zoe", "POST", path, json={**selection, "taskId": "repair"}
                )
            ).status_code,
            404,
        )

    async def test_directory_refresh_keeps_ids_and_existing_links(self):
        client = await self.make()
        source_id = str(uuid4())
        inventory = [
            {
                "id": source_id,
                "site_key": "worldcashbox",
                "content_type": "product",
                "schema_version": 1,
                "entry_key": "sku",
                "current_revision": {"number": 1, "payload": {"name": "Initial"}},
            }
        ]

        async def refresh():
            entries = load_inventory(json.dumps(inventory).encode(), "worldcashbox")
            async with self.w.sessions.begin() as db:
                return await reconcile_inventory(
                    db, "wcb", "worldcashbox", entries, apply=True, archive_missing=True
                )

        self.assertEqual((await refresh())["new"], 1)
        path = f"/clients/{client['id']}/equipment"
        product = (await self.w.call("eugene", "GET", "/products")).json()["items"][0]
        created = await self.w.call(
            "anna", "POST", path, json={"name": "Device", "product_id": product["id"]}
        )
        self.assertEqual(created.status_code, 201)
        product_path = f"/products/{product['id']}"
        self.assertIsNone(product["image_url"])
        self.assertEqual((await self.w.call("zoe", "GET", product_path)).status_code, 404)
        image_url = "https://media.worldcashbox.ru/variants/example.webp"
        inventory[0]["image_url"] = image_url
        self.assertEqual((await refresh())["updated"], 1)
        lookup = await self.w.call("eugene", "GET", product_path)
        self.assertEqual(lookup.status_code, 200, lookup.text)
        self.assertEqual(lookup.json()["image_url"], image_url)
        listing = (await self.w.call("anna", "GET", "/products")).json()["items"][0]
        self.assertEqual((listing["id"], listing["image_url"]), (product["id"], image_url))

        del inventory[0]["image_url"]  # An older export supplies no photo data.
        inventory[0]["current_revision"] = {"number": 2, "payload": {"name": "Renamed"}}
        self.assertEqual((await refresh())["updated"], 1)
        self.assertEqual((await refresh())["unchanged"], 1)
        self.assertEqual((await self.w.call("anna", "GET", product_path)).json()["image_url"], image_url)

        inventory[0]["image_url"] = None
        inventory[0]["current_revision"]["number"] = 1
        with self.assertRaisesRegex(ValueError, "stale export"):
            await refresh()
        self.assertEqual((await self.w.call("anna", "GET", product_path)).json()["image_url"], image_url)
        inventory[0]["current_revision"]["number"] = 2
        self.assertEqual((await refresh())["updated"], 1)
        self.assertIsNone((await self.w.call("eugene", "GET", product_path)).json()["image_url"])
        result = (await self.w.call("anna", "GET", path)).json()[0]
        self.assertEqual(
            (result["product_id"], result["product_name"]), (product["id"], "Renamed")
        )
