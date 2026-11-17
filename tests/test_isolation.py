"""Slice 5: tenant isolation — org scope, WCB-only routes, no wcb fallback."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException  # noqa: E402

from app.dependencies import assert_wcb_org, require_org_slug  # noqa: E402
from app.services.modules import modules_for_user  # noqa: E402
from tests.support.disposable_db import (  # noqa: E402
    assert_disposable_database_url,
    start_disposable_postgres,
    stop_disposable_postgres,
)


class IsolationUnitTests(unittest.TestCase):
    def test_require_org_slug_rejects_empty(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            require_org_slug(SimpleNamespace(org_id=""))
        self.assertEqual(ctx.exception.status_code, 403)

    def test_assert_wcb_org_rejects_other(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            assert_wcb_org(SimpleNamespace(org_id="demo"))
        self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(assert_wcb_org(SimpleNamespace(org_id="wcb")), "wcb")

    def test_modules_hide_wcb_only_and_internal_for_non_wcb(self) -> None:
        os.environ["TENANT_MODULES_PATH"] = "tenants/wcb/modules.yaml"
        from app import config as config_mod

        config_mod.settings = config_mod.Settings()
        from app.services import modules as modules_mod

        modules_mod.settings = config_mod.settings

        allowed = ["knowledge", "board", "content", "sites"]
        wcb = modules_for_user(allowed, org_id="wcb")
        other = modules_for_user(allowed, org_id="partner")
        wcb_ids = {m.id for m in wcb}
        other_ids = {m.id for m in other}
        self.assertIn("knowledge", wcb_ids)
        self.assertIn("board", wcb_ids)
        self.assertNotIn("knowledge", other_ids)
        self.assertIn("board", other_ids)
        self.assertIn("content", other_ids)  # Pulse is tenant-scoped, granted by Office
        self.assertIn("sites", other_ids)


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


@unittest.skipUnless(_docker_ok(), "Docker required for isolation integration tests")
class IsolationIntegrationTests(unittest.IsolatedAsyncioTestCase):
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

    async def asyncSetUp(self) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SERVER_SESSIONS"] = "false"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-isolation"
        os.environ["SECRET_KEY"] = "test-secret-key-isolation"
        os.environ["TENANT_MODULES_PATH"] = "tenants/wcb/modules.yaml"

        config_mod.settings = config_mod.Settings()
        from app import security as security_mod
        from app.services import modules as modules_mod

        security_mod.settings = config_mod.settings
        modules_mod.settings = config_mod.settings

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

    async def _seed(self) -> dict[str, str]:
        from app.database import SessionLocal
        from app.models import User, Organization, OrganizationMembership, Capability, OrganizationEntitlement
        from app.security import hash_password
        from app.services import audit as audit_svc

        async with SessionLocal() as db:
            wcb_admin = User(
                email="admin-a@example.com",
                password_hash=hash_password("password-a-12"),
                name="Admin A",
                first_name="Admin",
                role="admin",
                org_id="wcb",
                modules=["knowledge", "board", "finance"],
            )
            wcb_peer = User(
                email="peer-a@example.com",
                password_hash=hash_password("password-a-12"),
                name="Peer A",
                first_name="Peer",
                role="manager",
                org_id="wcb",
                modules=["board"],
            )
            other_admin = User(
                email="admin-b@example.com",
                password_hash=hash_password("password-b-12"),
                name="Admin B",
                first_name="Admin",
                role="admin",
                org_id="partner",
                modules=["board", "knowledge"],
            )
            empty_org = User(
                email="empty@example.com",
                password_hash=hash_password("password-e-12"),
                name="Empty Org",
                first_name="Empty",
                role="admin",
                org_id="",
                modules=["board"],
            )
            db.add_all([wcb_admin, wcb_peer, other_admin, empty_org])
            await db.flush()
            for slug, people in (("wcb", [wcb_admin, wcb_peer]), ("partner", [other_admin])):
                org = Organization(name=slug, slug=slug, status="active")
                db.add(org)
                await db.flush()
                for person in people:
                    db.add(OrganizationMembership(organization_id=org.id, user_id=person.id,
                                                  role=person.role, status="active"))
                for key in ("board", "knowledge", "finance"):
                    if await db.get(Capability, key) is None:
                        db.add(Capability(key=key, kind="module", title=key))
                        await db.flush()
                    db.add(OrganizationEntitlement(organization_id=org.id, capability_key=key,
                                                  source="manual", value_json={"enabled": True}))
            await audit_svc.record(
                db,
                action="seed",
                actor=wcb_admin,
                entity_type="test",
                entity_id="wcb-only",
            )
            await audit_svc.record(
                db,
                action="seed",
                actor=other_admin,
                entity_type="test",
                entity_id="partner-only",
            )
            await db.commit()
            return {
                "wcb_admin": wcb_admin.id,
                "wcb_peer": wcb_peer.id,
                "other_admin": other_admin.id,
                "empty_org": empty_org.id,
            }

    def _client(self):
        from httpx import ASGITransport, AsyncClient

        from app.main import app

        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

    async def _login(self, client, email: str, password: str) -> str:
        resp = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": password},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        return resp.json()["access_token"]

    async def test_cross_org_users_and_audit_and_wcb_routes(self) -> None:
        ids = await self._seed()
        async with self._client() as client:
            token_b = await self._login(client, "admin-b@example.com", "password-b-12")
            headers_b = {"Authorization": f"Bearer {token_b}"}

            users_b = await client.get("/api/v1/users", headers=headers_b)
            self.assertEqual(users_b.status_code, 200, users_b.text)
            emails = {u["email"] for u in users_b.json()}
            self.assertEqual(emails, {"admin-b@example.com"})
            self.assertNotIn("admin-a@example.com", emails)

            # Foreign user id looks like 404
            patch = await client.patch(
                f"/api/v1/users/{ids['wcb_peer']}",
                headers=headers_b,
                json={"phone": "+100"},
            )
            self.assertEqual(patch.status_code, 404)

            audit_b = await client.get("/api/v1/audit", headers=headers_b)
            self.assertEqual(audit_b.status_code, 403)

            fin = await client.get("/api/v1/finance/overview", headers=headers_b)
            self.assertEqual(fin.status_code, 403)

            # Dogfood APIs stay closed even if DB modules were poisoned with WCB-only ids.
            for path in (
                "/api/v1/knowledge/projects",
                # Files are open to other orgs only for Tasks cards; KB entities stay wcb-only.
                "/api/v1/files?entity_type=project&entity_id=00000000-0000-0000-0000-000000000000",
                "/api/v1/files/catalog/projects",
                "/api/v1/yandex/overview",
                "/api/v1/mailings/sender",
            ):
                denied = await client.get(path, headers=headers_b)
                self.assertEqual(
                    denied.status_code,
                    403,
                    f"{path} → {denied.status_code}: {denied.text}",
                )

            # Cross-org notification target looks like 404.
            notif = await client.post(
                "/api/v1/notifications",
                headers=headers_b,
                json={
                    "user_id": ids["wcb_peer"],
                    "body": "leak?",
                    "title": "x",
                    "priority": "normal",
                },
            )
            self.assertEqual(notif.status_code, 404, notif.text)

            pl = await client.get("/api/v1/partner-leads/settings", headers=headers_b)
            self.assertEqual(pl.status_code, 403)

            mods = await client.get("/api/v1/modules", headers=headers_b)
            self.assertEqual(mods.status_code, 200, mods.text)
            mod_ids = {m["id"] for m in mods.json()}
            self.assertNotIn("knowledge", mod_ids)

            token_a = await self._login(client, "admin-a@example.com", "password-a-12")
            headers_a = {"Authorization": f"Bearer {token_a}"}
            users_a = await client.get("/api/v1/users", headers=headers_a)
            self.assertEqual(users_a.status_code, 200)
            emails_a = {u["email"] for u in users_a.json()}
            self.assertEqual(emails_a, {"admin-a@example.com", "peer-a@example.com"})
            self.assertNotIn("admin-b@example.com", emails_a)

            # Inbox is scoped to the session's org: A's notification never shows in B.
            made = await client.post(
                "/api/v1/notifications",
                headers=headers_a,
                json={"body": "only-a", "title": "a", "priority": "normal"},
            )
            self.assertEqual(made.status_code, 201, made.text)
            list_a = await client.get("/api/v1/notifications", headers=headers_a)
            self.assertIn("only-a", {n["body"] for n in list_a.json()})
            list_b = await client.get("/api/v1/notifications", headers=headers_b)
            self.assertNotIn("only-a", {n["body"] for n in list_b.json()})
            count_b = await client.get("/api/v1/notifications/unread-count", headers=headers_b)
            self.assertEqual(count_b.json()["count"], 0)
            read_b = await client.post(
                f"/api/v1/notifications/{made.json()['id']}/read", headers=headers_b
            )
            self.assertEqual(read_b.status_code, 404)

            # Empty org_id → 403 on org-scoped admin list
            token_e = await self._login(client, "empty@example.com", "password-e-12")
            empty_list = await client.get(
                "/api/v1/users",
                headers={"Authorization": f"Bearer {token_e}"},
            )
            self.assertEqual(empty_list.status_code, 403)

    async def test_create_user_with_foreign_org_email_sends_invitation(self) -> None:
        await self._seed()
        async with self._client() as client:
            token_b = await self._login(client, "admin-b@example.com", "password-b-12")
            headers_b = {"Authorization": f"Bearer {token_b}"}
            body = {"email": "peer-a@example.com", "first_name": "Peer", "role": "manager"}

            resp = await client.post("/api/v1/users", json=body, headers=headers_b)
            self.assertEqual(resp.status_code, 202, resp.text)
            self.assertEqual(resp.json(), {"invited": True, "email": "peer-a@example.com"})

            # Account was not attached or modified: org B still has only its admin.
            users_b = await client.get("/api/v1/users", headers=headers_b)
            self.assertEqual({u["email"] for u in users_b.json()}, {"admin-b@example.com"})
            invites = await client.get("/api/v1/organizations/current/invitations", headers=headers_b)
            self.assertEqual([i["email"] for i in invites.json()], ["peer-a@example.com"])

            # Same org: still a plain conflict.
            token_a = await self._login(client, "admin-a@example.com", "password-a-12")
            dup = await client.post(
                "/api/v1/users", json=body, headers={"Authorization": f"Bearer {token_a}"}
            )
            self.assertEqual(dup.status_code, 409, dup.text)

    async def test_people_role_follows_workspaces_and_admin_switch(self) -> None:
        await self._seed()
        async with self._client() as client:
            token = await self._login(client, "admin-b@example.com", "password-b-12")
            headers = {"Authorization": f"Bearer {token}"}
            cfg = (await client.get("/api/v1/workspaces/configuration", headers=headers)).json()["configuration"]
            cfg["roles"].append({
                "key": "tasks-only", "title": "Только задачи", "organization": "partner",
                "full_access": False, "permissions": {"board": ["read", "write"]},
                "organization_actions": [],
                "defaults": {"modules": ["board"], "home": "/tasks", "tasks_view": "board", "tasks_filter": "self"},
            })
            put = await client.put("/api/v1/workspaces/configuration", json=cfg, headers=headers)
            self.assertEqual(put.status_code, 200, put.text)

            def body(email, places, **extra):
                return {"email": email, "first_name": "Тест", "workspace_roles": places, **extra}

            tasks_only = await client.post("/api/v1/users", json=body("t1@example.com", ["tasks-only"]), headers=headers)
            self.assertEqual(tasks_only.status_code, 201, tasks_only.text)
            self.assertEqual(tasks_only.json()["role"], "viewer")
            dev = await client.post("/api/v1/users", json=body("t2@example.com", ["developer"]), headers=headers)
            self.assertEqual(dev.json()["role"], "manager")
            boss = await client.post("/api/v1/users", json=body("t3@example.com", ["tasks-only"], admin=True), headers=headers)
            self.assertEqual(boss.json()["role"], "admin")

            uid = tasks_only.json()["id"]
            promoted = await client.patch(f"/api/v1/users/{uid}", json={"admin": True}, headers=headers)
            self.assertEqual(promoted.json()["role"], "admin")
            demoted = await client.patch(f"/api/v1/users/{uid}", json={"admin": False}, headers=headers)
            self.assertEqual(demoted.json()["role"], "viewer")
            # Saving unchanged places keeps a manually granted level.
            same = await client.patch(f"/api/v1/users/{dev.json()['id']}", json={"workspace_roles": ["developer"]}, headers=headers)
            self.assertEqual(same.json()["role"], "manager")

            me = (await client.get("/api/v1/auth/me", headers=headers)).json()["id"]
            own = await client.patch(f"/api/v1/users/{me}", json={"admin": False}, headers=headers)
            self.assertEqual(own.status_code, 400, own.text)


if __name__ == "__main__":
    unittest.main()
