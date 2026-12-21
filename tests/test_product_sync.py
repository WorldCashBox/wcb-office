from unittest.mock import patch

from tests.test_clients import ClientsCase
from app.models import Product
from app.product_sync import sync
from app.desk.services import saby_catalog_sync as retail


class ProductSyncTests(ClientsCase):
    async def test_price_only(self):
        await self.w.add_user("owner", workspace=None, modules=["products"])
        created = await self.w.call("owner", "POST", "/products", json=dict(
            name="Model", code="X", sbis_id="45", exchange_mode="price", stock=7, price=10))
        raw = [{"id": 45, "balance": 0, "cost": 20}]
        preview = await self.w.call("owner", "POST", "/products/exchange/sbis/retail-preview",
                                    json={"items": raw})
        self.assertEqual(preview.json()["items"][0]["changes"], {"price": "20"})
        raw[0]["balance"] = "-1,00"
        with patch("app.product_sync.fetch_product_rows", return_value=raw):
            report = await sync(self.w.sessions, 7, apply=True)
            self.assertEqual((report["updated"], report["negative_skipped"]), (1, 1))
        async with self.w.sessions() as db:
            row = await db.get(Product, created.json()["id"])
            self.assertEqual((row.price, row.stock), (20, 7))

    async def seed_catalog(self):
        async with self.w.sessions.begin() as db:
            rows = [
                Product(org_id=org, code=str(i), name="Test", price=10, stock=5,
                        exchange_mode=mode, sbis_id=ref)
                for i, (org, mode, ref) in enumerate([
                    ("wcb", "stock", "1"), ("wcb", "price_stock", "2"),
                    ("wcb", "off", "3"), ("other", "price_stock", "1"),
                    ("wcb", "stock", "4")])
            ]
            rows[-1].source_site = "worldcashbox"
            rows[-1].source_id = "entry"
            db.add_all(rows)
            await db.flush()
            return [r.id for r in rows]

    async def test_snapshot(self):
        ids = await self.seed_catalog()
        raw = [{"id": 1, "balance": 0, "cost": 42}, {"id": 2, "cost": "12,50"},
               {"id": 3, "balance": 1}, {"id": 4, "balance": 3}]
        with patch("app.product_sync.fetch_product_rows", return_value=raw):
            preview = await sync(self.w.sessions, 7)
            self.assertEqual((preview["changed"], preview["updated"], preview["sites_matches"]), (2, 0, 1))
            self.assertEqual((await sync(self.w.sessions, 7, apply=True))["updated"], 2)
            self.assertEqual((await sync(self.w.sessions, 7, apply=True))["updated"], 0)
        async with self.w.sessions() as db:
            rows = [await db.get(Product, key) for key in ids]
            self.assertEqual([(p.price, p.stock, p.source_revision) for p in rows],
                             [(10, 0, 2), (12.5, 5, 2)] + [(10, 5, 1)] * 3)

    async def test_conflict_and_duplicate(self):
        ids = await self.seed_catalog()
        raw = [{"id": 1, "balance": 0}, {"id": 2, "balance": 9}]

        async def edit(point):
            async with self.w.sessions.begin() as db:
                (await db.get(Product, ids[1])).source_revision += 1
            return raw

        with patch("app.product_sync.fetch_product_rows", side_effect=edit):
            with self.assertRaises(RuntimeError):
                await sync(self.w.sessions, 7, apply=True)
        with patch("app.product_sync.fetch_product_rows", return_value=raw + [{"id": "1"}]):
            with self.assertRaises(ValueError):
                await sync(self.w.sessions, 7, apply=True)
        async with self.w.sessions() as db:
            self.assertEqual((await db.get(Product, ids[0])).stock, 5)

    async def test_retail_pages(self):
        pages = [{"points": [{"id": 7}]},
                 {"items": [{"isFolder": True, "id": 9}, {"id": 1, "archived": True}], "outcome": {"hasMore": True}},
                 {"items": [{"id": 2, "cost": 5}], "outcome": {"hasMore": False}},
                 {"items": [{"id": 3, "balance": 0}]}]
        with patch.object(retail, "is_configured", return_value=True), patch.object(
                retail, "_retail_get", side_effect=pages):
            self.assertEqual(await retail.fetch_product_rows(7),
                             [{"id": 2, "cost": 5}, {"id": 3, "balance": 0}])

    async def test_repeated_page_stops_snapshot(self):
        page = {"items": [{"id": 10, "balance": 1}], "outcome": {"hasMore": True}}
        with patch.object(retail, "is_configured", return_value=True), patch.object(
                retail, "_retail_get", side_effect=[{"points": [{"id": 7}]}, page, page]):
            with self.assertRaises(retail.SabyApiError):
                await retail.fetch_product_rows(7)
