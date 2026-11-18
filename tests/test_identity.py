"""Slice 6: identity lifecycle — signup, reset, invite, switch, flag off."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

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


@unittest.skipUnless(_docker_ok(), "Docker required for identity integration tests")
class IdentityIntegrationTests(unittest.IsolatedAsyncioTestCase):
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

    async def _reset_db(self, *, signup: bool = True, sessions: bool = False) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SIGNUP_ENABLED"] = "true" if signup else "false"
        os.environ["AUTH_SERVER_SESSIONS"] = "true" if sessions else "false"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-identity"
        os.environ["SECRET_KEY"] = "test-secret-key-identity"
        os.environ["TENANT_MODULES_PATH"] = "tenants/wcb/modules.yaml"

        config_mod.settings = config_mod.Settings()
        from app import security as security_mod
        from app import sessions as sessions_mod
        from app.routers import auth as auth_mod
        from app.routers import organizations as orgs_mod
        from app.routers import signup as signup_mod
        from app.services.identity import mail as mail_mod
        from app.services.identity import signup as signup_svc

        auth_mod.settings = config_mod.settings
        signup_mod.settings = config_mod.settings
        orgs_mod.settings = config_mod.settings
        security_mod.settings = config_mod.settings
        sessions_mod.settings = config_mod.settings
        signup_svc.settings = config_mod.settings
        mail_mod.clear_captured()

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

    def _captured_token(self, kind: str) -> str:
        from app.services.identity import mail as mail_mod

        for row in reversed(mail_mod.CAPTURED):
            if row.get("kind") == kind and row.get("token"):
                return str(row["token"])
        self.fail(f"no captured token for kind={kind}")

    async def test_flag_off_blocks_signup(self) -> None:
        await self._reset_db(signup=False)
        async with self._client() as client:
            resp = await client.post(
                "/api/v1/signup",
                json={
                    "email": "a@example.com",
                    "password": "password12",
                    "org_name": "Acme",
                },
            )
            self.assertEqual(resp.status_code, 403)

    async def test_signup_verify_idempotent_and_forgot_reset(self) -> None:
        await self._reset_db(signup=True, sessions=False)
        async with self._client() as client:
            r = await client.post(
                "/api/v1/signup",
                json={
                    "email": "owner@example.com",
                    "password": "password12",
                    "org_name": "Acme Corp",
                    "first_name": "Ada",
                    "last_name": "Lovelace",
                },
            )
            self.assertEqual(r.status_code, 200, r.text)
            token = self._captured_token("signup_verify")

            v1 = await client.post("/api/v1/signup/verify", json={"token": token})
            self.assertEqual(v1.status_code, 200, v1.text)
            user = v1.json()["user"]
            self.assertEqual(user["email"], "owner@example.com")
            self.assertTrue(user["org_id"])

            v2 = await client.post("/api/v1/signup/verify", json={"token": token})
            self.assertEqual(v2.status_code, 200, v2.text)
            self.assertEqual(v2.json()["user"]["id"], user["id"])

            from sqlalchemy import func, select

            from app.database import SessionLocal
            from app.models import Organization, OrganizationMembership, User

            async with SessionLocal() as db:
                orgs = (await db.execute(select(func.count()).select_from(Organization))).scalar_one()
                self.assertEqual(orgs, 1)
                owners = (
                    await db.execute(
                        select(func.count())
                        .select_from(OrganizationMembership)
                        .where(OrganizationMembership.role == "owner")
                    )
                ).scalar_one()
                self.assertEqual(owners, 1)

            # Forgot — unknown email still 200
            unk = await client.post(
                "/api/v1/auth/forgot-password",
                json={"email": "nobody@example.com"},
            )
            self.assertEqual(unk.status_code, 200)

            forgot = await client.post(
                "/api/v1/auth/forgot-password",
                json={"email": "owner@example.com"},
            )
            self.assertEqual(forgot.status_code, 200)
            reset_tok = self._captured_token("password_reset")
            reset = await client.post(
                "/api/v1/auth/reset-password",
                json={"token": reset_tok, "password": "newpass123"},
            )
            self.assertEqual(reset.status_code, 200, reset.text)

            bad = await client.post(
                "/api/v1/auth/login",
                json={"email": "owner@example.com", "password": "password12"},
            )
            self.assertEqual(bad.status_code, 401)
            ok = await client.post(
                "/api/v1/auth/login",
                json={"email": "owner@example.com", "password": "newpass123"},
            )
            self.assertEqual(ok.status_code, 200, ok.text)

    async def test_invite_accept_and_org_switch(self) -> None:
        await self._reset_db(signup=True, sessions=True)
        from app.services.identity import mail as mail_mod

        async with self._client() as client:
            await client.post(
                "/api/v1/signup",
                json={
                    "email": "boss@example.com",
                    "password": "password12",
                    "org_name": "Boss Org",
                    "first_name": "Boss",
                },
            )
            verify_tok = self._captured_token("signup_verify")
            origin = {"Origin": "http://localhost:3010"}
            boss = await client.post(
                "/api/v1/signup/verify",
                json={"token": verify_tok},
                headers=origin,
            )
            self.assertEqual(boss.status_code, 200, boss.text)
            access = boss.json()["access_token"]
            headers = {**origin, "Authorization": f"Bearer {access}"}

            # Seed second org + membership for switch: create via invite flow to new user, then
            # also create second org manually for boss by second signup user... Simpler:
            # invite member, then add boss to second org via DB.
            invite = await client.post(
                "/api/v1/organizations/current/invitations",
                headers=headers,
                json={"email": "member@example.com", "role": "manager"},
            )
            self.assertEqual(invite.status_code, 201, invite.text)
            inv_tok = self._captured_token("invitation")

            async with self._client() as recipient:
                preview = await recipient.post("/api/v1/invitations/preview", json={"token": inv_tok})
                self.assertEqual(preview.json(), {"organization": "Boss Org", "mode": "register"})
                accept = await recipient.post(
                    "/api/v1/invitations/accept",
                    headers=origin,
                    json={"token": inv_tok, "password": "memberpass1", "first_name": "Mem"},
                )
            self.assertEqual(accept.status_code, 200, accept.text)
            self.assertEqual(accept.json()["user"]["email"], "member@example.com")

            # Build second org for boss and switch
            from uuid import uuid4

            from app.database import SessionLocal
            from app.models import Organization, OrganizationMembership, User
            from sqlalchemy import select

            async with SessionLocal() as db:
                boss_user = (
                    await db.execute(select(User).where(User.email == "boss@example.com"))
                ).scalar_one()
                org2 = Organization(
                    id=str(uuid4()),
                    name="Second",
                    slug="second",
                    status="active",
                )
                db.add(org2)
                await db.flush()
                db.add(
                    OrganizationMembership(
                        id=str(uuid4()),
                        organization_id=org2.id,
                        user_id=boss_user.id,
                        role="owner",
                        status="active",
                    )
                )
                await db.commit()
                org2_id = org2.id

            orgs = await client.get("/api/v1/organizations", headers=headers)
            self.assertEqual(orgs.status_code, 200, orgs.text)
            self.assertGreaterEqual(len(orgs.json()), 2)

            switched = await client.post(
                f"/api/v1/organizations/{org2_id}/switch",
                headers=headers,
            )
            self.assertEqual(switched.status_code, 200, switched.text)
            self.assertEqual(switched.json()["user"]["org_id"], "second")

            second_headers = {**origin, "Authorization": f"Bearer {switched.json()['access_token']}"}
            sent = await client.post("/api/v1/organizations/current/invitations", headers=second_headers,
                                     json={"email": "member@example.com", "role": "viewer"})
            self.assertEqual(sent.status_code, 201, sent.text)
            token = {"token": self._captured_token("invitation")}
            wrong = await client.post("/api/v1/invitations/preview", headers=second_headers, json=token)
            self.assertEqual(wrong.json()["mode"], "switch_account")
            self.assertEqual((await client.post("/api/v1/invitations/accept",
                                                headers=second_headers, json=token)).status_code, 403)
            async with self._client() as recipient:
                preview = await recipient.post("/api/v1/invitations/preview", json=token)
                self.assertEqual(preview.json(), {"organization": "Second", "mode": "login"})
                self.assertEqual((await recipient.post("/api/v1/invitations/accept",
                                                       headers=origin, json=token)).status_code, 403)
                login = await recipient.post("/api/v1/auth/login", headers=origin,
                                             json={"email": "member@example.com", "password": "memberpass1"})
                self.assertEqual(login.status_code, 200, login.text)
                recipient_headers = {**origin, "Authorization": f"Bearer {login.json()['access_token']}"}
                preview = await recipient.post("/api/v1/invitations/preview", headers=recipient_headers, json=token)
                self.assertEqual(preview.json()["mode"], "accept")
                accepted = await recipient.post("/api/v1/invitations/accept", headers=recipient_headers, json=token)
                self.assertEqual(accepted.status_code, 200, accepted.text)
                self.assertEqual(accepted.json()["user"]["org_id"], "second")
                self.assertEqual(accepted.json()["user"]["role"], "viewer")
                accepted_headers = {**origin, "Authorization": f"Bearer {accepted.json()['access_token']}"}
                org_list = await recipient.get("/api/v1/organizations", headers=accepted_headers)
                self.assertEqual({o["slug"] for o in org_list.json()}, {"boss-org", "second"})
                self.assertEqual((await recipient.post("/api/v1/invitations/accept",
                                                       headers=accepted_headers, json=token)).status_code, 400)
            history = await client.get("/api/v1/organizations/current/invitations?history=true",
                                       headers=second_headers)
            self.assertEqual(history.status_code, 200, history.text)
            self.assertEqual([row["status"] for row in history.json()], ["accepted"])

            logout_all = await client.post("/api/v1/auth/logout-all", headers=headers)
            self.assertEqual(logout_all.status_code, 200, logout_all.text)

    async def test_create_organization_from_session(self) -> None:
        await self._reset_db(signup=True, sessions=True)
        async with self._client() as client:
            await client.post(
                "/api/v1/signup",
                json={
                    "email": "multi@example.com",
                    "password": "password12",
                    "org_name": "First Org",
                    "first_name": "Multi",
                },
            )
            from app.services.identity import mail as mail_mod

            token = next(
                e["token"] for e in mail_mod.CAPTURED if e.get("kind") == "signup_verify" and e.get("token")
            )
            origin = {"Origin": "http://localhost:3010"}
            verified = await client.post(
                "/api/v1/signup/verify",
                json={"token": token},
                headers=origin,
            )
            self.assertEqual(verified.status_code, 200, verified.text)
            headers = {
                **origin,
                "Authorization": f"Bearer {verified.json()['access_token']}",
            }

            created = await client.post(
                "/api/v1/organizations",
                headers=headers,
                json={"name": "Second Org"},
            )
            self.assertEqual(created.status_code, 201, created.text)
            self.assertEqual(created.json()["user"]["org_id"], "second-org")

            orgs = await client.get("/api/v1/organizations", headers=headers)
            self.assertEqual(orgs.status_code, 200)
            slugs = {o["slug"] for o in orgs.json()}
            self.assertIn("first-org", slugs)
            self.assertIn("second-org", slugs)


if __name__ == "__main__":
    unittest.main()
