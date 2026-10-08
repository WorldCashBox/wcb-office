"""DB integration tests for platform site registry (disposable Postgres only)."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path

from sqlalchemy.pool import NullPool

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from tests.support.disposable_db import (  # noqa: E402
    assert_disposable_database_url,
    start_disposable_postgres,
    stop_disposable_postgres,
)


class PlatformSitesIntegrationTests(unittest.TestCase):
    db_url: str = ""

    @classmethod
    def setUpClass(cls) -> None:
        # Must fail hard (not SkipTest) when disposable Postgres cannot start.
        cls.db_url = start_disposable_postgres()
        assert_disposable_database_url(cls.db_url)

    @classmethod
    def tearDownClass(cls) -> None:
        stop_disposable_postgres()

    def test_module_gate_crud_seed_and_concurrent_patch(self) -> None:
        assert_disposable_database_url(self.db_url)
        asyncio.run(self._scenario())

    async def _scenario(self) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

        import httpx

        from app.config import settings
        from app import database as database_mod
        from app.main import app
        from app.models import Base, User
        from app.security import create_access_token
        from app.services.platform_sites import ensure_worldcashbox_seed

        settings.database_url = self.db_url
        engine = create_async_engine(self.db_url, echo=False, poolclass=NullPool)
        session_factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        database_mod.engine = engine
        database_mod.SessionLocal = session_factory

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.execute(text("TRUNCATE TABLE platform_sites, audit_events, users CASCADE"))

        async def make_user(*, email: str, role: str, org_id: str, modules: list[str]) -> User:
            async with session_factory() as db:
                user = User(
                    email=email,
                    # Auth in these tests uses Bearer JWT only; password path unused.
                    password_hash="unused-for-bearer-tests",
                    name=email.split("@")[0],
                    first_name=email.split("@")[0],
                    role=role,
                    org_id=org_id,
                    modules=modules,
                )
                db.add(user)
                await db.commit()
                await db.refresh(user)
                return user

        def auth(user: User) -> dict[str, str]:
            return {"Authorization": f"Bearer {create_access_token(user)}"}

        admin = await make_user(
            email="admin@wcb.test",
            role="admin",
            org_id="wcb",
            modules=["sites"],
        )
        admin_b = await make_user(
            email="admin-b@wcb.test",
            role="admin",
            org_id="wcb",
            modules=["sites"],
        )
        manager = await make_user(
            email="manager@wcb.test",
            role="manager",
            org_id="wcb",
            modules=["sites"],
        )
        no_module = await make_user(
            email="none@wcb.test",
            role="admin",
            org_id="wcb",
            modules=["knowledge"],
        )
        other = await make_user(
            email="other@tenant.test",
            role="admin",
            org_id="other",
            modules=["sites"],
        )
        blank_org = await make_user(
            email="blank-org@wcb.test",
            role="admin",
            org_id="",
            modules=["sites"],
        )

        transport = httpx.ASGITransport(app=app)
        try:
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                r = await client.get("/api/v1/platform/sites", headers=auth(no_module))
                self.assertEqual(r.status_code, 403, r.text)

                async with session_factory() as db:
                    first = await ensure_worldcashbox_seed(db)
                    await db.commit()
                    first_id = first.id
                    first.name = "manual-name"
                    first.registry_version = 7
                    await db.commit()

                async with session_factory() as db:
                    second = await ensure_worldcashbox_seed(db)
                    await db.commit()
                    self.assertEqual(second.id, first_id)
                    self.assertEqual(second.name, "manual-name")
                    self.assertEqual(second.registry_version, 7)

                r = await client.get("/api/v1/platform/sites", headers=auth(admin))
                self.assertEqual(r.status_code, 200, r.text)
                body = r.json()
                self.assertEqual(len(body), 1)
                self.assertEqual(body[0]["site_key"], "worldcashbox")
                self.assertEqual(body[0]["org_id"], "wcb")
                self.assertEqual(body[0]["registry_version"], 7)

                # Blank org_id must not fall open to tenant wcb.
                r = await client.get("/api/v1/platform/sites", headers=auth(blank_org))
                self.assertEqual(r.status_code, 403, r.text)
                self.assertNotIn("worldcashbox", r.text)
                r = await client.get(
                    "/api/v1/platform/sites/worldcashbox", headers=auth(blank_org)
                )
                self.assertEqual(r.status_code, 403, r.text)
                self.assertNotIn("manual-name", r.text)

                r = await client.get(
                    "/api/v1/platform/sites/worldcashbox", headers=auth(admin)
                )
                self.assertEqual(r.status_code, 200, r.text)

                r = await client.get(
                    "/api/v1/platform/sites/worldcashbox", headers=auth(other)
                )
                self.assertEqual(r.status_code, 404, r.text)
                r = await client.get("/api/v1/platform/sites", headers=auth(other))
                self.assertEqual(r.status_code, 200, r.text)
                self.assertEqual(r.json(), [])

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(manager),
                    json={
                        "site_key": "demo",
                        "name": "Demo",
                        "origins": {
                            "production": "https://example.com",
                            "preview": "https://example.com",
                        },
                    },
                )
                self.assertEqual(r.status_code, 403, r.text)

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "demo",
                        "name": "Demo",
                        "origins": {
                            "production": "https://example.com/",
                            "preview": "http://localhost:3010",
                        },
                    },
                )
                self.assertEqual(r.status_code, 201, r.text)
                created = r.json()
                self.assertEqual(created["site_key"], "demo")
                self.assertEqual(created["org_id"], "wcb")
                self.assertEqual(created["registry_version"], 1)
                self.assertEqual(created["origins"]["production"], "https://example.com")
                self.assertEqual(created["origins"]["preview"], "http://localhost:3010")

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "ws-name",
                        "name": "   ",
                        "origins": {"production": "https://example.com"},
                    },
                )
                self.assertEqual(r.status_code, 422, r.text)

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "bad-port",
                        "name": "X",
                        "origins": {"production": "https://example.com:abc"},
                    },
                )
                self.assertEqual(r.status_code, 422, r.text)

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "demo",
                        "name": "Demo 2",
                        "origins": {"production": "https://example.com"},
                    },
                )
                self.assertEqual(r.status_code, 409, r.text)
                self.assertEqual(r.json()["detail"], "site_key_conflict")

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "Bad_Key",
                        "name": "X",
                        "origins": {"production": "https://ok.example"},
                    },
                )
                self.assertEqual(r.status_code, 422, r.text)

                r = await client.post(
                    "/api/v1/platform/sites",
                    headers=auth(admin),
                    json={
                        "site_key": "bad-origin",
                        "name": "X",
                        "origins": {"production": "http://example.com"},
                    },
                )
                self.assertEqual(r.status_code, 422, r.text)

                r = await client.patch(
                    "/api/v1/platform/sites/demo",
                    headers=auth(admin),
                    json={"base_registry_version": 1, "name": "Demo Updated"},
                )
                self.assertEqual(r.status_code, 200, r.text)
                self.assertEqual(r.json()["registry_version"], 2)
                self.assertEqual(r.json()["name"], "Demo Updated")

                r = await client.patch(
                    "/api/v1/platform/sites/demo",
                    headers=auth(admin),
                    json={"base_registry_version": 2, "name": "Demo Updated"},
                )
                self.assertEqual(r.status_code, 200, r.text)
                self.assertEqual(r.json()["registry_version"], 2)

                r = await client.patch(
                    "/api/v1/platform/sites/demo",
                    headers=auth(admin),
                    json={"base_registry_version": 1, "name": "Stale"},
                )
                self.assertEqual(r.status_code, 409, r.text)
                self.assertEqual(r.json()["detail"], "registry_conflict")

                r = await client.get("/api/v1/platform/sites/demo", headers=auth(admin))
                self.assertEqual(r.status_code, 200, r.text)
                self.assertEqual(r.json()["name"], "Demo Updated")
                self.assertEqual(r.json()["registry_version"], 2)

                r = await client.patch(
                    "/api/v1/platform/sites/demo",
                    headers=auth(other),
                    json={"base_registry_version": 2, "active": False},
                )
                self.assertEqual(r.status_code, 404, r.text)

                # Concurrent PATCH: exactly one winner with FOR UPDATE.
                async def patch_name(user: User, name: str):
                    async with httpx.AsyncClient(
                        transport=httpx.ASGITransport(app=app), base_url="http://test"
                    ) as c:
                        return await c.patch(
                            "/api/v1/platform/sites/demo",
                            headers=auth(user),
                            json={"base_registry_version": 2, "name": name},
                        )

                r1, r2 = await asyncio.gather(
                    patch_name(admin, "Concurrent A"),
                    patch_name(admin_b, "Concurrent B"),
                )
                codes = sorted([r1.status_code, r2.status_code])
                self.assertEqual(codes, [200, 409], f"r1={r1.text} r2={r2.text}")
                details = {r.status_code: r for r in (r1, r2)}
                self.assertEqual(details[409].json()["detail"], "registry_conflict")
                self.assertEqual(details[200].json()["registry_version"], 3)

                r = await client.get("/api/v1/platform/sites/demo", headers=auth(admin))
                self.assertEqual(r.status_code, 200, r.text)
                self.assertEqual(r.json()["registry_version"], 3)
                self.assertIn(r.json()["name"], {"Concurrent A", "Concurrent B"})
        finally:
            await engine.dispose()


if __name__ == "__main__":
    unittest.main()
