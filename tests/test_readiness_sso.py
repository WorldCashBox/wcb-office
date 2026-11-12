"""Readiness SSO: CSRF allowlist, session enforcement, concurrent refresh, content catalog."""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlparse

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


class CookieCsrfUnitTests(unittest.TestCase):
    def setUp(self) -> None:
        from app import config as config_mod
        from app import sessions as sessions_mod

        os.environ["AUTH_SERVER_SESSIONS"] = "true"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["CORS_ORIGINS"] = "http://localhost:3010"
        os.environ["COOKIE_CSRF_EXTRA_ORIGINS"] = "https://hub.worldcashbox.ru,http://localhost:5173"
        config_mod.settings = config_mod.Settings()
        sessions_mod.settings = config_mod.settings
        self.sessions = sessions_mod

    def _req(self, origin: str | None = None, referer: str | None = None):
        headers = {}
        if origin is not None:
            headers["origin"] = origin
        if referer is not None:
            headers["referer"] = referer
        return SimpleNamespace(headers=headers)

    def test_refresh_allows_exact_hub_origin(self) -> None:
        self.sessions.assert_cookie_csrf(
            self._req(origin="https://hub.worldcashbox.ru"),
            allow_hub=True,
        )

    def test_login_rejects_hub_origin(self) -> None:
        from fastapi import HTTPException

        with self.assertRaises(HTTPException) as ctx:
            self.sessions.assert_cookie_csrf(
                self._req(origin="https://hub.worldcashbox.ru"),
                allow_hub=False,
            )
        self.assertEqual(ctx.exception.status_code, 403)

    def test_bad_origin_good_referer_rejected(self) -> None:
        from fastapi import HTTPException

        with self.assertRaises(HTTPException):
            self.sessions.assert_cookie_csrf(
                self._req(
                    origin="https://evil.example",
                    referer="http://localhost:3010/app",
                ),
                allow_hub=True,
            )

    def test_missing_origin_rejected(self) -> None:
        from fastapi import HTTPException

        with self.assertRaises(HTTPException) as ctx:
            self.sessions.assert_cookie_csrf(self._req(), allow_hub=True)
        self.assertEqual(ctx.exception.detail, "Missing Origin")

    def test_null_origin_rejected(self) -> None:
        from fastapi import HTTPException

        with self.assertRaises(HTTPException):
            self.sessions.assert_cookie_csrf(self._req(origin="null"), allow_hub=True)

    def test_wrong_scheme_or_port_rejected(self) -> None:
        from fastapi import HTTPException

        with self.assertRaises(HTTPException):
            self.sessions.assert_cookie_csrf(
                self._req(origin="https://localhost:3010"),
                allow_hub=False,
            )
        with self.assertRaises(HTTPException):
            self.sessions.assert_cookie_csrf(
                self._req(origin="http://localhost:3011"),
                allow_hub=False,
            )

    def test_normalize_origin_exact(self) -> None:
        self.assertEqual(
            self.sessions.normalize_origin("https://hub.worldcashbox.ru/path"),
            "https://hub.worldcashbox.ru",
        )
        self.assertIsNone(self.sessions.normalize_origin("null"))


class ContentCatalogPilotTests(unittest.TestCase):
    def test_pilot_sees_content_despite_internal_only(self) -> None:
        from app.services.modules import modules_for_user

        ids = {m.id for m in modules_for_user(["content", "board", "knowledge"], org_id="msa-auto")}
        self.assertIn("content", ids)
        self.assertIn("board", ids)
        self.assertNotIn("knowledge", ids)

    def test_any_external_org_sees_granted_content(self) -> None:
        from app.services.modules import modules_for_user

        ids = {m.id for m in modules_for_user(["content", "board", "knowledge"], org_id="partner")}
        self.assertIn("content", ids)
        self.assertIn("board", ids)
        self.assertNotIn("knowledge", ids)

    def test_empty_grant_fail_closed(self) -> None:
        from app.services.modules import modules_for_user

        self.assertEqual(modules_for_user([], org_id="msa-auto"), [])


@unittest.skipUnless(_docker_ok(), "Docker required for session integration tests")
class ReadinessSsoSessionIntegrationTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.db_url = start_disposable_postgres()
        assert_disposable_database_url(cls.db_url)
        parsed = urlparse(cls.db_url.replace("postgresql+asyncpg://", "postgresql://", 1))
        print(
            f"disposable_db host={parsed.hostname} port={parsed.port} db={(parsed.path or '').lstrip('/')}"
        )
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

    async def _reset_db(
        self,
        *,
        auth_server_sessions: bool,
        enforce_access_session: bool = False,
        allow_sidless: bool = True,
    ) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SERVER_SESSIONS"] = "true" if auth_server_sessions else "false"
        os.environ["AUTH_ENFORCE_ACCESS_SESSION"] = "true" if enforce_access_session else "false"
        os.environ["AUTH_ALLOW_SIDLESS_ACCESS"] = "true" if allow_sidless else "false"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["CORS_ORIGINS"] = "http://localhost:3010"
        os.environ["COOKIE_CSRF_EXTRA_ORIGINS"] = "https://hub.worldcashbox.ru"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-for-sessions"
        os.environ["SECRET_KEY"] = "test-secret-key-for-sessions"

        config_mod.settings = config_mod.Settings()
        from app import jwks as jwks_mod
        from app import security as security_mod
        from app import sessions as sessions_mod
        from app import dependencies as dep_mod
        from app.routers import auth as auth_mod

        auth_mod.settings = config_mod.settings
        sessions_mod.settings = config_mod.settings
        security_mod.settings = config_mod.settings
        jwks_mod.settings = config_mod.settings
        dep_mod.settings = config_mod.settings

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

    def _origin_headers(self, origin: str = "http://localhost:3010") -> dict[str, str]:
        return {"Origin": origin}

    async def _seed_user_with_membership(self) -> None:
        from app.database import SessionLocal
        from app.models import Organization, OrganizationMembership, User
        from app.security import hash_password
        from scripts.backfill_control_plane import run_backfill

        async with SessionLocal() as db:
            db.add(
                User(
                    email="sso@example.com",
                    password_hash=hash_password("sso-password-12"),
                    name="Sso User",
                    first_name="Sso",
                    role="admin",
                    org_id="wcb",
                    modules=["board", "content"],
                )
            )
            await db.commit()

        self.assertEqual(await run_backfill(), 0)

        async with SessionLocal() as db:
            from sqlalchemy import select

            user = (
                await db.execute(select(User).where(User.email == "sso@example.com"))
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

    async def test_concurrent_refresh_single_active_replacement(self) -> None:
        from httpx import ASGITransport, AsyncClient
        from sqlalchemy import func, select

        from app.database import SessionLocal
        from app.main import app
        from app.models import Session as DbSession
        from app.security import refresh_cookie_name
        from app.sessions import hash_refresh_token

        await self._reset_db(auth_server_sessions=True, enforce_access_session=True)
        await self._seed_user_with_membership()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": "sso@example.com", "password": "sso-password-12"},
                headers=self._origin_headers(),
            )
            self.assertEqual(login.status_code, 200, login.text)
            raw = login.cookies.get(refresh_cookie_name())
            self.assertTrue(raw)

            async def do_refresh():
                return await client.post(
                    "/api/v1/auth/refresh",
                    headers=self._origin_headers(),
                    cookies={refresh_cookie_name(): raw},
                )

            first, second = await asyncio.gather(do_refresh(), do_refresh())
            codes = sorted([first.status_code, second.status_code])
            self.assertEqual(codes, [200, 401], f"{first.text} | {second.text}")

            async with SessionLocal() as db:
                active = (
                    await db.execute(
                        select(func.count())
                        .select_from(DbSession)
                        .where(DbSession.status == "active")
                    )
                ).scalar_one()
                self.assertEqual(active, 1)
                rotated = (
                    await db.execute(
                        select(func.count())
                        .select_from(DbSession)
                        .where(DbSession.status == "rotated")
                    )
                ).scalar_one()
                self.assertEqual(rotated, 1)
                winner = first if first.status_code == 200 else second
                new_raw = winner.cookies.get(refresh_cookie_name())
                self.assertTrue(new_raw)
                active_row = (
                    await db.execute(select(DbSession).where(DbSession.status == "active"))
                ).scalar_one()
                self.assertEqual(active_row.refresh_token_hash, hash_refresh_token(new_raw))

    async def test_logout_rejects_old_access_when_enforced(self) -> None:
        from httpx import ASGITransport, AsyncClient

        from app.main import app
        from app.security import access_cookie_name, refresh_cookie_name

        await self._reset_db(auth_server_sessions=True, enforce_access_session=True)
        await self._seed_user_with_membership()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": "sso@example.com", "password": "sso-password-12"},
                headers=self._origin_headers(),
            )
            self.assertEqual(login.status_code, 200, login.text)
            access = login.json()["access_token"]
            refresh = login.cookies.get(refresh_cookie_name())

            me_ok = await client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {access}"},
            )
            self.assertEqual(me_ok.status_code, 200, me_ok.text)

            logout = await client.post(
                "/api/v1/auth/logout",
                headers=self._origin_headers(),
                cookies={
                    access_cookie_name(): access,
                    refresh_cookie_name(): refresh,
                },
            )
            self.assertEqual(logout.status_code, 200, logout.text)

            me_denied = await client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {access}"},
            )
            self.assertEqual(me_denied.status_code, 401, me_denied.text)

            ctx = await client.get(
                "/api/v1/auth/session-context",
                headers={"Authorization": f"Bearer {access}"},
            )
            self.assertEqual(ctx.status_code, 401, ctx.text)

    async def test_sidless_grace_when_allowed(self) -> None:
        from httpx import ASGITransport, AsyncClient

        from app.main import app
        from app.security import create_access_token
        from app.database import SessionLocal
        from sqlalchemy import select
        from app.models import User

        await self._reset_db(
            auth_server_sessions=True,
            enforce_access_session=True,
            allow_sidless=True,
        )
        await self._seed_user_with_membership()

        async with SessionLocal() as db:
            user = (
                await db.execute(select(User).where(User.email == "sso@example.com"))
            ).scalar_one()
            sideless = create_access_token(user)  # no sid

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            me = await client.get(
                "/api/v1/auth/me",
                headers={"Authorization": f"Bearer {sideless}"},
            )
            self.assertEqual(me.status_code, 200, me.text)

    async def test_hub_origin_cannot_login(self) -> None:
        from httpx import ASGITransport, AsyncClient

        from app.main import app

        await self._reset_db(auth_server_sessions=True)
        await self._seed_user_with_membership()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": "sso@example.com", "password": "sso-password-12"},
                headers=self._origin_headers("https://hub.worldcashbox.ru"),
            )
            self.assertEqual(login.status_code, 403, login.text)


if __name__ == "__main__":
    unittest.main()
