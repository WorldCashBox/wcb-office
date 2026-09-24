"""Slice 4: server sessions — issue, rotate, revoke, flag off."""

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


@unittest.skipUnless(_docker_ok(), "Docker required for session integration tests")
class ServerSessionsIntegrationTests(unittest.IsolatedAsyncioTestCase):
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

    async def _reset_db(self, *, auth_server_sessions: bool) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SERVER_SESSIONS"] = "true" if auth_server_sessions else "false"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-for-sessions"
        os.environ["SECRET_KEY"] = "test-secret-key-for-sessions"

        config_mod.settings = config_mod.Settings()
        # Routers/helpers bind `from app.config import settings` at import time —
        # rebind so flag mutations take effect for ASGI requests.
        from app import jwks as jwks_mod
        from app import security as security_mod
        from app import sessions as sessions_mod
        from app.routers import auth as auth_mod

        auth_mod.settings = config_mod.settings
        sessions_mod.settings = config_mod.settings
        security_mod.settings = config_mod.settings
        jwks_mod.settings = config_mod.settings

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

    async def _seed_user_with_membership(self) -> None:
        from app.database import SessionLocal
        from app.models import Organization, OrganizationMembership, User
        from app.security import hash_password
        from scripts.backfill_control_plane import run_backfill

        async with SessionLocal() as db:
            db.add(
                User(
                    email="sess@example.com",
                    password_hash=hash_password("sess-password-12"),
                    name="Sess User",
                    first_name="Sess",
                    role="admin",
                    org_id="wcb",
                    modules=["board"],
                )
            )
            await db.commit()

        self.assertEqual(await run_backfill(), 0)

        # Ensure membership exists (backfill should create org + membership)
        async with SessionLocal() as db:
            from sqlalchemy import select

            user = (
                await db.execute(select(User).where(User.email == "sess@example.com"))
            ).scalar_one()
            org = (
                await db.execute(select(Organization).where(Organization.slug == "wcb"))
            ).scalar_one_or_none()
            if org is None:
                org = Organization(slug="wcb", name="WCB", status="active")
                db.add(org)
                await db.flush()
            membership = (
                await db.execute(
                    select(OrganizationMembership).where(
                        OrganizationMembership.user_id == user.id,
                        OrganizationMembership.organization_id == org.id,
                    )
                )
            ).scalar_one_or_none()
            if membership is None:
                db.add(
                    OrganizationMembership(
                        organization_id=org.id,
                        user_id=user.id,
                        role="owner",
                        status="active",
                    )
                )
                await db.commit()

    def _origin_headers(self) -> dict[str, str]:
        return {"Origin": "http://localhost:3010"}

    def _refresh_cookie(self, response) -> str | None:
        from app.security import refresh_cookie_name

        return response.cookies.get(refresh_cookie_name())

    async def test_login_creates_session_and_refresh_rotates(self) -> None:
        from httpx import ASGITransport, AsyncClient
        from sqlalchemy import func, select

        from app.database import SessionLocal
        from app.main import app
        from app.models import Session as DbSession
        from app.security import decode_token, refresh_cookie_name
        from app.sessions import hash_refresh_token

        await self._reset_db(auth_server_sessions=True)
        await self._seed_user_with_membership()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": "sess@example.com", "password": "sess-password-12"},
                headers=self._origin_headers(),
            )
            self.assertEqual(login.status_code, 200, login.text)
            raw1 = self._refresh_cookie(login)
            self.assertTrue(raw1)
            access_payload = decode_token(login.json()["access_token"], expected_type="access")
            self.assertIn("sid", access_payload)

            async with SessionLocal() as db:
                count = (
                    await db.execute(select(func.count()).select_from(DbSession))
                ).scalar_one()
                self.assertEqual(count, 1)
                row = (await db.execute(select(DbSession))).scalar_one()
                self.assertEqual(row.status, "active")
                self.assertEqual(row.refresh_token_hash, hash_refresh_token(raw1))
                self.assertEqual(row.id, access_payload["sid"])

            refresh = await client.post(
                "/api/v1/auth/refresh",
                headers=self._origin_headers(),
                cookies={refresh_cookie_name(): raw1},
            )
            self.assertEqual(refresh.status_code, 200, refresh.text)
            raw2 = self._refresh_cookie(refresh)
            self.assertTrue(raw2)
            self.assertNotEqual(raw1, raw2)

            # Old refresh must fail
            stale = await client.post(
                "/api/v1/auth/refresh",
                headers=self._origin_headers(),
                cookies={refresh_cookie_name(): raw1},
            )
            self.assertEqual(stale.status_code, 401)

            async with SessionLocal() as db:
                rows = (await db.execute(select(DbSession).order_by(DbSession.created_at))).scalars().all()
                self.assertEqual(len(rows), 2)
                statuses = {r.status for r in rows}
                self.assertEqual(statuses, {"rotated", "active"})
                active = next(r for r in rows if r.status == "active")
                self.assertEqual(active.refresh_token_hash, hash_refresh_token(raw2))

            logout = await client.post(
                "/api/v1/auth/logout",
                headers=self._origin_headers(),
                cookies={refresh_cookie_name(): raw2},
            )
            self.assertEqual(logout.status_code, 200, logout.text)

            after_logout = await client.post(
                "/api/v1/auth/refresh",
                headers=self._origin_headers(),
                cookies={refresh_cookie_name(): raw2},
            )
            self.assertEqual(after_logout.status_code, 401)

            async with SessionLocal() as db:
                active_left = (
                    await db.execute(
                        select(func.count())
                        .select_from(DbSession)
                        .where(DbSession.status == "active")
                    )
                ).scalar_one()
                self.assertEqual(active_left, 0)

    async def test_flag_off_does_not_write_sessions(self) -> None:
        from httpx import ASGITransport, AsyncClient
        from sqlalchemy import func, select

        from app.database import SessionLocal
        from app.main import app
        from app.models import Session as DbSession
        from app.security import decode_token

        await self._reset_db(auth_server_sessions=False)
        await self._seed_user_with_membership()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": "sess@example.com", "password": "sess-password-12"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            payload = decode_token(login.json()["access_token"], expected_type="access")
            self.assertNotIn("sid", payload)

            async with SessionLocal() as db:
                count = (
                    await db.execute(select(func.count()).select_from(DbSession))
                ).scalar_one()
                self.assertEqual(count, 0)

    async def test_jwks_empty_without_key(self) -> None:
        from httpx import ASGITransport, AsyncClient

        from app import config as config_mod
        from app.main import app

        await self._reset_db(auth_server_sessions=True)
        os.environ.pop("OFFICE_JWT_PRIVATE_KEY", None)
        config_mod.settings = config_mod.Settings()
        from app import jwks as jwks_mod

        jwks_mod.settings = config_mod.settings

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/api/v1/.well-known/jwks.json")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.json(), {"keys": []})


if __name__ == "__main__":
    unittest.main()
