"""Verify product links through the normal Clients and Tasks-facing API routes."""

import json
from datetime import UTC, datetime
from uuid import uuid4

from tests.test_clients import ClientsCase
from app.models import Product
from app.services.products_inventory import load_inventory, reconcile_inventory


class ProductLinksTests(ClientsCase):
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
