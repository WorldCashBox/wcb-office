"""Slice 8: public signup hardening — RL, SMTP fail-closed, lifecycle."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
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

# Exists but has no usable SMTP profile — blocks fallback to home/.secrets on CI
_EMPTY_MAILRU = Path(tempfile.gettempdir()) / "wcb-office-empty-mailru.json"
_EMPTY_MAILRU.write_text(
    '{"default_profile":"personal","profiles":{"personal":{}}}\n',
    encoding="utf-8",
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


@unittest.skipUnless(_docker_ok(), "Docker required for public signup integration tests")
class PublicSignupIntegrationTests(unittest.IsolatedAsyncioTestCase):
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

    async def _reset_db(
        self,
        *,
        signup: bool = True,
        production: bool = False,
        cron_secret: str = "test-auth-cron",
    ) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
        from sqlalchemy.pool import NullPool

        from app import config as config_mod
        from app import database as db_mod
        from app import security as security_mod
        from app.routers import auth as auth_mod
        from app.routers import signup as signup_mod
        from app.services.identity import mail as mail_mod
        from app.services.identity import signup as signup_svc
        from app.services.mailings import provider as mailings_provider

        os.environ["DATABASE_URL"] = self.db_url
        os.environ["AUTH_SIGNUP_ENABLED"] = "true" if signup else "false"
        os.environ["AUTH_SERVER_SESSIONS"] = "false"
        os.environ["APP_ENV"] = "production" if production else "development"
        os.environ["PUBLIC_URL"] = "http://localhost:3010"
        os.environ["OFFICE_JWT_SECRET"] = "test-office-jwt-secret-public-signup"
        os.environ["SECRET_KEY"] = "test-secret-key-public-signup"
        os.environ["TENANT_MODULES_PATH"] = "tenants/wcb/modules.yaml"
        os.environ["AUTH_CRON_SECRET"] = cron_secret
        # Force no SMTP (empty profile file must exist so fallback does not scan home/.secrets)
        os.environ["MAIL_SMTP_HOST"] = ""
        os.environ["MAIL_SMTP_USER"] = ""
        os.environ["MAIL_SMTP_PASSWORD"] = ""
        os.environ["MAILRU_CREDENTIALS_PATH"] = str(_EMPTY_MAILRU)

        config_mod.settings = config_mod.Settings()
        security_mod.settings = config_mod.settings
        auth_mod.settings = config_mod.settings
        signup_mod.settings = config_mod.settings
        signup_svc.settings = config_mod.settings
        mail_mod.settings = config_mod.settings
        mailings_provider.settings = config_mod.settings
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

    async def test_existing_email_returns_409(self) -> None:
        await self._reset_db(signup=True, production=False)
        from app.database import SessionLocal
        from app.models import User
        from app.security import hash_password

        async with SessionLocal() as db:
            db.add(
                User(
                    id=str(uuid4()),
                    email="taken@example.com",
                    password_hash=hash_password("password12"),
                    name="Taken",
                    first_name="Taken",
                    last_name="User",
                    role="admin",
                    org_id="wcb",
                    modules=[],
                )
            )
            await db.commit()

        async with self._client() as client:
            resp = await client.post(
                "/api/v1/signup",
                json={
                    "email": "taken@example.com",
                    "password": "password12",
                    "org_name": "New Org",
                },
            )
            self.assertEqual(resp.status_code, 409, resp.text)
            self.assertIn("уже зарегистрирован", resp.json()["detail"])
            self.assertIn("организацию", resp.json()["detail"].lower())

    async def test_production_signup_without_smtp_returns_503(self) -> None:
        await self._reset_db(signup=True, production=True)
        from app import config as app_config
        from app.services.identity import mail as mail_mod

        self.assertFalse(mail_mod.smtp_ready())
        self.assertTrue(app_config.settings.is_production)
        self.assertTrue(app_config.settings.auth_signup_enabled)
        async with self._client() as client:
            resp = await client.post(
                "/api/v1/signup",
                json={
                    "email": "a@example.com",
                    "password": "password12",
                    "org_name": "Acme",
                },
            )
            self.assertEqual(resp.status_code, 503, resp.text)

    async def test_rate_limit_persists_in_postgres(self) -> None:
        await self._reset_db(signup=True, production=False)
        async with self._client() as client:
            # Dev mode allows CAPTURED mail; hammer same IP+email until 429
            last = None
            for i in range(6):
                last = await client.post(
                    "/api/v1/signup",
                    json={
                        "email": f"user{i}@example.com",
                        "password": "password12",
                        "org_name": f"Org {i}",
                    },
                )
            self.assertEqual(last.status_code, 429, last.text if last else "")

    async def test_lifecycle_expires_stale_rows(self) -> None:
        await self._reset_db(signup=True, production=False, cron_secret="cron-secret")
        from app.database import SessionLocal
        from app.models import OrganizationInvitation, PasswordResetToken, SignupRequest
        from app.security import hash_password
        from app.services.identity.tokens import hash_token

        past = datetime.now(UTC) - timedelta(days=3)
        async with SessionLocal() as db:
            from app.models import Organization, User

            user = User(
                id=str(uuid4()),
                email="stale-user@example.com",
                password_hash=hash_password("password12"),
                name="Stale User",
                first_name="Stale",
                last_name="User",
                role="admin",
                org_id="tmp-lifecycle",
                modules=[],
            )
            db.add(user)
            org = Organization(
                id=str(uuid4()),
                name="Tmp",
                slug="tmp-lifecycle",
                status="active",
                entitlements_version=0,
            )
            db.add(org)
            await db.flush()
            db.add(
                SignupRequest(
                    id=str(uuid4()),
                    email_normalized="stale@example.com",
                    email_display="stale@example.com",
                    password_hash=hash_password("password12"),
                    org_name="Stale",
                    verification_token_hash=hash_token("stale-token"),
                    expires_at=past,
                    attempts=0,
                )
            )
            db.add(
                PasswordResetToken(
                    id=str(uuid4()),
                    user_id=user.id,
                    token_hash=hash_token("reset-stale"),
                    expires_at=past,
                )
            )
            db.add(
                OrganizationInvitation(
                    id=str(uuid4()),
                    organization_id=org.id,
                    email_normalized="invite@example.com",
                    role="viewer",
                    token_hash=hash_token("invite-stale"),
                    expires_at=past,
                    status="pending",
                )
            )
            await db.commit()

        async with self._client() as client:
            bad = await client.post(
                "/api/v1/auth/cron/lifecycle",
                headers={"X-Cron-Secret": "wrong"},
            )
            self.assertEqual(bad.status_code, 401)

            ok = await client.post(
                "/api/v1/auth/cron/lifecycle",
                headers={"X-Cron-Secret": "cron-secret"},
            )
            self.assertEqual(ok.status_code, 200, ok.text)
            body = ok.json()
            self.assertGreaterEqual(body["signup_requests_deleted"], 1)
            self.assertGreaterEqual(body["invitations_expired"], 1)

        from sqlalchemy import select, func

        async with SessionLocal() as db:
            open_signups = (
                await db.execute(
                    select(func.count())
                    .select_from(SignupRequest)
                    .where(SignupRequest.consumed_at.is_(None))
                )
            ).scalar_one()
            self.assertEqual(open_signups, 0)
            pending = (
                await db.execute(
                    select(func.count())
                    .select_from(OrganizationInvitation)
                    .where(OrganizationInvitation.status == "pending")
                )
            ).scalar_one()
            self.assertEqual(pending, 0)

    async def test_login_pending_signup_returns_email_not_verified(self) -> None:
        await self._reset_db(signup=True, production=False)
        from app.database import SessionLocal
        from app.models import SignupRequest
        from app.security import hash_password
        from app.services.identity.tokens import hash_token

        email = "pending@example.com"
        password = "password12"
        async with SessionLocal() as db:
            db.add(
                SignupRequest(
                    id=str(uuid4()),
                    email_normalized=email,
                    email_display=email,
                    password_hash=hash_password(password),
                    org_name="Pending Org",
                    verification_token_hash=hash_token("pending-verify"),
                    expires_at=datetime.now(UTC) + timedelta(hours=24),
                    attempts=0,
                )
            )
            await db.commit()

        async with self._client() as client:
            wrong = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": "wrong-password"},
            )
            self.assertEqual(wrong.status_code, 401, wrong.text)
            self.assertEqual(wrong.json()["detail"], "Invalid credentials")

            pending = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": password},
            )
            self.assertEqual(pending.status_code, 403, pending.text)
            self.assertEqual(pending.json()["detail"], "email_not_verified")

    async def test_login_expired_signup_returns_signup_expired(self) -> None:
        await self._reset_db(signup=True, production=False)
        from app.database import SessionLocal
        from app.models import SignupRequest
        from app.security import hash_password
        from app.services.identity.tokens import hash_token

        email = "expired-signup@example.com"
        password = "password12"
        async with SessionLocal() as db:
            db.add(
                SignupRequest(
                    id=str(uuid4()),
                    email_normalized=email,
                    email_display=email,
                    password_hash=hash_password(password),
                    org_name="Expired Org",
                    verification_token_hash=hash_token("expired-verify"),
                    expires_at=datetime.now(UTC) - timedelta(hours=1),
                    attempts=0,
                )
            )
            await db.commit()

        async with self._client() as client:
            resp = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": password},
            )
            self.assertEqual(resp.status_code, 403, resp.text)
            self.assertEqual(resp.json()["detail"], "signup_expired")

    async def test_identity_ops_forbidden_for_external(self) -> None:
        await self._reset_db(signup=False)
        from app.database import SessionLocal
        from app.models import Organization, OrganizationMembership, User
        from app.security import hash_password

        email = "ext@example.com"
        async with SessionLocal() as db:
            org = Organization(
                id=str(uuid4()),
                name="Ext",
                slug="external",
                status="active",
                entitlements_version=1,
            )
            db.add(org)
            user = User(
                id=str(uuid4()),
                email=email,
                password_hash=hash_password("password12"),
                name="Ext Admin",
                first_name="Ext",
                last_name="Admin",
                role="admin",
                org_id="external",
                modules=["board"],
            )
            db.add(user)
            await db.flush()
            db.add(
                OrganizationMembership(
                    id=str(uuid4()),
                    organization_id=org.id,
                    user_id=user.id,
                    role="owner",
                    status="active",
                )
            )
            await db.commit()

        async with self._client() as client:
            login = await client.post(
                "/api/v1/auth/login",
                json={"email": email, "password": "password12"},
            )
            self.assertEqual(login.status_code, 200, login.text)
            token = login.json()["access_token"]
            resp = await client.get(
                "/api/v1/platform/identity-ops",
                headers={"Authorization": f"Bearer {token}"},
            )
            self.assertEqual(resp.status_code, 403)
