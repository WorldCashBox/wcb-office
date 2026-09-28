"""Slice 7: entitlements administration — platform CRUD, materialize, current."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from tests.support.disposable_db import (  # noqa: E402
    assert_disposable_database_url,
    start_disposable_postgres,
    stop_disposable_postgres,
)


def _docker_ok() -> bool:
    try:
        subprocess.run(
            ["docker", "info"],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        return True
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return False


@unittest.skipUnless(_docker_ok(), "Docker required for entitlements integration tests")
class EntitlementsIntegrationTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.db_url = start_disposable_postgres()
        assert_disposable_database_url(cls.db_url)
        os.environ["DATABASE_URL"] = cls.db_url

    @classmethod
    def tearDownClass(cls) -> None:
        stop_disposable_postgres()

    def _alembic(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["DATABASE_URL"] = self.db_url
        env["PYTHONPATH"] = str(ROOT / "apps" / "api") + os.pathsep + str(ROOT)
        return subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=str(ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )

    async def _reset_db(self) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod
        from app import security as security_mod

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SIGNUP_ENABLED"] = "false"
        os.environ["AUTH_SERVER_SESSIONS"] = "false"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-entitlements"
        os.environ["SECRET_KEY"] = "test-secret-key-entitlements"
        os.environ["TENANT_MODULES_PATH"] = "tenants/wcb/modules.yaml"

        config_mod.settings = config_mod.Settings()
        security_mod.settings = config_mod.settings

        await db_mod.engine.dispose()

        bootstrap = create_async_engine(self.db_url, echo=False, poolclass=NullPool)
        try:
            async with bootstrap.begin() as conn:
                await conn.execute(text("DROP SCHEMA public CASCADE"))
                await conn.execute(text("CREATE SCHEMA public"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO office"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO public"))
        finally:
            await bootstrap.dispose()

        up = self._alembic("upgrade", "head")
        self.assertEqual(up.returncode, 0, up.stdout + up.stderr)

        db_mod.engine = create_async_engine(self.db_url, echo=False, poolclass=NullPool)
        db_mod.SessionLocal = async_sessionmaker(
            db_mod.engine, class_=AsyncSession, expire_on_commit=False
        )

    async def asyncTearDown(self) -> None:
        from app import database as db_mod

        await db_mod.engine.dispose()

    def _client(self):
        from httpx import ASGITransport, AsyncClient

        from app.main import app

        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

    async def _seed_users(self) -> tuple[str, str, str, str]:
        """Create WCB admin + external org owner. Returns (wcb_email, ext_email, org_id, starter_id)."""
        from app.database import SessionLocal
        from app.models import (
            Capability,
            Offering,
            OfferingItem,
            Organization,
            OrganizationEntitlement,
            OrganizationMembership,
            OrganizationSubscription,
            User,
        )
        from app.security import hash_password

        wcb_email = "wcb-admin@example.com"
        ext_email = "ext-owner@example.com"
        async with SessionLocal() as db:
            for key in ("board", "content", "sites"):
                if await db.get(Capability, key) is None:
                    db.add(
                        Capability(key=key, kind="module", title=key, description="", meta={})
                    )
            await db.flush()

            starter = Offering(
                id=str(uuid4()),
                name="Starter",
                status="active",
                is_default_signup=True,
                description="seed",
            )
            db.add(starter)
            await db.flush()
            for key in ("board", "content"):
                db.add(
                    OfferingItem(
                        id=str(uuid4()),
                        offering_id=starter.id,
                        capability_key=key,
                        value_json={"enabled": True},
                    )
                )

            wcb_org = Organization(
                id=str(uuid4()),
                name="WorldCashbox",
                slug="wcb",
                status="active",
                entitlements_version=1,
            )
            ext_org = Organization(
                id=str(uuid4()),
                name="External Co",
                slug="external",
                status="active",
                entitlements_version=1,
            )
            db.add(wcb_org)
            db.add(ext_org)
            await db.flush()

            wcb_user = User(
                id=str(uuid4()),
                email=wcb_email,
                password_hash=hash_password("password12"),
                name="WCB Admin",
                first_name="WCB",
                last_name="Admin",
                role="admin",
                org_id="wcb",
                modules=["board", "content", "sites"],
            )
            ext_user = User(
                id=str(uuid4()),
                email=ext_email,
                password_hash=hash_password("password12"),
                name="Ext Owner",
                first_name="Ext",
                last_name="Owner",
                role="admin",
                org_id="external",
                modules=["board"],
            )
            db.add(wcb_user)
            db.add(ext_user)
            await db.flush()

            db.add(
                OrganizationMembership(
                    id=str(uuid4()),
                    organization_id=wcb_org.id,
                    user_id=wcb_user.id,
                    role="owner",
                    status="active",
                )
            )
            db.add(
                OrganizationMembership(
                    id=str(uuid4()),
                    organization_id=ext_org.id,
                    user_id=ext_user.id,
                    role="owner",
                    status="active",
                )
            )
            db.add(
                OrganizationSubscription(
                    id=str(uuid4()),
                    organization_id=ext_org.id,
                    offering_id=starter.id,
                    status="active",
                    source="manual",
                )
            )
            db.add(
                OrganizationEntitlement(
                    id=str(uuid4()),
                    organization_id=ext_org.id,
                    capability_key="board",
                    value_json={"enabled": True},
                    source="offering",
                )
            )
            await db.commit()
            return wcb_email, ext_email, ext_org.id, starter.id

    async def _login(self, client, email: str) -> str:
        r = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": "password12"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["access_token"]

    async def test_platform_crud_materialize_override_and_current(self) -> None:
        await self._reset_db()
        wcb_email, ext_email, ext_org_id, starter_id = await self._seed_users()

        async with self._client() as client:
            wcb_token = await self._login(client, wcb_email)
            ext_token = await self._login(client, ext_email)
            wh = {"Authorization": f"Bearer {wcb_token}"}
            eh = {"Authorization": f"Bearer {ext_token}"}

            # Non-WCB admin cannot list platform offerings
            forbidden = await client.get("/api/v1/platform/offerings", headers=eh)
            self.assertEqual(forbidden.status_code, 403)

            # Capability create
            cap = await client.post(
                "/api/v1/platform/capabilities",
                headers=wh,
                json={"key": "chat", "kind": "module", "title": "Chat"},
            )
            self.assertEqual(cap.status_code, 201, cap.text)

            # Offering CRUD + default uniqueness
            o2 = await client.post(
                "/api/v1/platform/offerings",
                headers=wh,
                json={
                    "name": "Pro",
                    "status": "active",
                    "items": [
                        {"capability_key": "board", "value_json": {"enabled": True}},
                        {"capability_key": "content", "value_json": {"enabled": True}},
                        {"capability_key": "sites", "value_json": {"enabled": True}},
                    ],
                },
            )
            self.assertEqual(o2.status_code, 201, o2.text)
            pro_id = o2.json()["id"]

            set_def = await client.post(
                f"/api/v1/platform/offerings/{pro_id}/set-default-signup",
                headers=wh,
            )
            self.assertEqual(set_def.status_code, 200, set_def.text)
            self.assertTrue(set_def.json()["is_default_signup"])

            listings = await client.get("/api/v1/platform/offerings", headers=wh)
            self.assertEqual(listings.status_code, 200)
            defaults = [o for o in listings.json() if o["is_default_signup"]]
            self.assertEqual(len(defaults), 1)
            self.assertEqual(defaults[0]["id"], pro_id)

            # Editing offering does not change already-assigned org entitlements
            patch = await client.patch(
                f"/api/v1/platform/offerings/{starter_id}",
                headers=wh,
                json={
                    "items": [
                        {"capability_key": "board", "value_json": {"enabled": True}},
                        {"capability_key": "sites", "value_json": {"enabled": True}},
                    ]
                },
            )
            self.assertEqual(patch.status_code, 200, patch.text)

            before = await client.get(
                f"/api/v1/platform/organizations/{ext_org_id}/entitlements",
                headers=wh,
            )
            self.assertEqual(before.status_code, 200, before.text)
            before_keys = {
                e["capability_key"]
                for e in before.json()["entitlements"]
                if e["source"] == "offering"
            }
            self.assertEqual(before_keys, {"board"})
            version_before = before.json()["organization"]["entitlements_version"]

            # Assign Pro subscription → materialize + bump version + dual-write modules
            assign = await client.put(
                f"/api/v1/platform/organizations/{ext_org_id}/subscription",
                headers=wh,
                json={"offering_id": pro_id, "status": "active"},
            )
            self.assertEqual(assign.status_code, 200, assign.text)

            after = await client.get(
                f"/api/v1/platform/organizations/{ext_org_id}/entitlements",
                headers=wh,
            )
            self.assertEqual(after.status_code, 200)
            after_body = after.json()
            after_keys = {
                e["capability_key"]
                for e in after_body["entitlements"]
                if e["source"] == "offering"
            }
            self.assertEqual(after_keys, {"board", "content", "sites"})
            self.assertGreater(after_body["organization"]["entitlements_version"], version_before)

            from app.database import SessionLocal
            from app.models import User
            from sqlalchemy import select

            async with SessionLocal() as db:
                ext_user = (
                    await db.execute(select(User).where(User.email == ext_email))
                ).scalar_one()
                # board/content are WCB-only until tenant isolation; JWT/modules strip them.
                self.assertEqual(set(ext_user.modules), {"sites"})

            # Override preserves offering rows; disable one module
            ov = await client.put(
                f"/api/v1/platform/organizations/{ext_org_id}/overrides/sites",
                headers=wh,
                json={"value_json": {"enabled": False}},
            )
            self.assertEqual(ov.status_code, 200, ov.text)

            cur = await client.get("/api/v1/entitlements/current", headers=eh)
            self.assertEqual(cur.status_code, 200, cur.text)
            cur_body = cur.json()
            self.assertNotIn("board", cur_body["modules"])
            self.assertNotIn("content", cur_body["modules"])
            self.assertNotIn("sites", cur_body["modules"])
            sites_row = next(
                e for e in cur_body["entitlements"] if e["capability_key"] == "sites"
            )
            self.assertEqual(sites_row["source"], "override")
            self.assertFalse(sites_row["enabled"])

            # Delete override restores offering-enabled sites in effective view
            deleted = await client.delete(
                f"/api/v1/platform/organizations/{ext_org_id}/overrides/sites",
                headers=wh,
            )
            self.assertEqual(deleted.status_code, 204, deleted.text)

            cur2 = await client.get("/api/v1/entitlements/current", headers=eh)
            self.assertEqual(cur2.status_code, 200)
            self.assertIn("sites", cur2.json()["modules"])
            self.assertNotIn("board", cur2.json()["modules"])
