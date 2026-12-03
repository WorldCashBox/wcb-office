"""Verify product links through the normal Clients and Tasks-facing API routes."""

from datetime import UTC, datetime
from uuid import uuid4

from tests.test_clients import ClientsCase
from app.models import Product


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
