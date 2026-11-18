"""Production mail errors must never be reported as successful invitations."""
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))

import httpx
from fastapi import FastAPI, HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.pool import StaticPool

from app import models as m
from app.database import get_db
from app.dependencies import get_current_user
from app.routers import organizations, users
from app.services.identity import mail
from app.services.identity.tokens import hash_token


@compiles(JSONB, "sqlite")
def sqlite_json(*args, **kwargs):
    return "JSON"


MESSAGE = dict(to="member@example.com", subject="Invitation", text="body", html="body",
               kind="invitation", token="private-token", link="https://example.test/invite?token=private-token")


class IdentityMailTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        mail.clear_captured()

    async def test_production_missing_smtp_fails_with_signup_on_or_off(self):
        for enabled in (True, False):
            with self.subTest(signup=enabled), patch.object(mail.app_config, "settings", SimpleNamespace(
                is_production=True, auth_signup_enabled=enabled
            )), patch.object(mail, "smtp_ready", return_value=False):
                with self.assertRaises(HTTPException) as error:
                    await mail.send_identity_email(**MESSAGE)
                self.assertEqual(error.exception.status_code, 503)
                self.assertIn("почта не настроена", error.exception.detail)
                self.assertEqual(mail.CAPTURED, [])

    async def test_development_can_capture_without_sending(self):
        with patch.object(mail.app_config, "settings", SimpleNamespace(is_production=False)), \
                patch.object(mail, "smtp_ready", return_value=False):
            await mail.send_identity_email(**MESSAGE)
        self.assertEqual(mail.CAPTURED[0]["token"], MESSAGE["token"])

    async def test_production_success_sends_without_retaining_token_or_link(self):
        provider = SimpleNamespace(send=AsyncMock())
        with patch.object(mail.app_config, "settings", SimpleNamespace(is_production=True)), \
                patch.object(mail, "smtp_ready", return_value=True), \
                patch("app.services.mailings.provider.get_email_provider", return_value=provider):
            await mail.send_identity_email(**MESSAGE)
        provider.send.assert_awaited_once_with(to=MESSAGE["to"], subject=MESSAGE["subject"],
                                               html=MESSAGE["html"], text=MESSAGE["text"])
        self.assertEqual(mail.CAPTURED, [])

    async def test_provider_failure_returns_safe_error_and_does_not_log_secret(self):
        provider = SimpleNamespace(send=AsyncMock(side_effect=RuntimeError("private-token")))
        with patch.object(mail.app_config, "settings", SimpleNamespace(is_production=True)), \
                patch.object(mail, "smtp_ready", return_value=True), \
                patch("app.services.mailings.provider.get_email_provider", return_value=provider), \
                self.assertLogs(mail.logger, level="ERROR") as logs:
            with self.assertRaises(HTTPException) as error:
                await mail.send_identity_email(**MESSAGE)
        self.assertEqual(error.exception.status_code, 503)
        self.assertNotIn("private-token", str(error.exception.detail) + " ".join(logs.output))
        self.assertEqual(mail.CAPTURED, [])


class InvitationDeliveryApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        tables = [m.User, m.Organization, m.OrganizationMembership, m.OrganizationInvitation,
                  m.OrgSetting, m.AuditEvent]
        async with self.engine.begin() as conn:
            await conn.run_sync(lambda c: m.Base.metadata.create_all(c, tables=[t.__table__ for t in tables]))
        async with self.sessions() as db:
            org = m.Organization(name="WCB", slug="wcb", status="active")
            self.admin = m.User(email="admin@example.test", name="Admin", role="admin",
                                org_id="wcb", password_hash="unused", modules=[])
            member = m.User(email=MESSAGE["to"], name="Member", role="manager",
                            org_id="other", password_hash="unused", modules=[])
            db.add_all([org, self.admin, member])
            await db.flush()
            self.invite = m.OrganizationInvitation(organization_id=org.id, email_normalized=member.email,
                role="manager", token_hash="old-hash", status="pending", inviter_user_id=self.admin.id,
                expires_at=datetime.now(UTC) + timedelta(days=1))
            db.add_all([self.invite, m.OrganizationMembership(
                organization_id=org.id, user_id=self.admin.id, role="owner", status="active",
            )])
            await db.commit()
        self.app = FastAPI()
        self.app.include_router(users.router, prefix="/api/v1")
        self.app.include_router(organizations.router, prefix="/api/v1")
        self.app.include_router(organizations.public_router, prefix="/api/v1")
        async def db_dependency():
            async with self.sessions() as db:
                yield db
        self.app.dependency_overrides[get_db] = db_dependency
        self.app.dependency_overrides[get_current_user] = lambda: self.admin
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test")
        mail.clear_captured()

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.engine.dispose()
        mail.clear_captured()

    async def test_missing_smtp_rolls_back_new_invitation_and_preserves_old_one(self):
        with patch.object(mail.app_config, "settings", SimpleNamespace(is_production=True, auth_signup_enabled=False)), \
                patch.object(mail, "smtp_ready", return_value=False):
            result = await self.client.post("/api/v1/users", json={"email": MESSAGE["to"], "first_name": "Member"})
        self.assertEqual(result.status_code, 503, result.text)
        self.assertIn("почта не настроена", result.json()["detail"])
        async with self.sessions() as db:
            invites = (await db.execute(select(m.OrganizationInvitation))).scalars().all()
            self.assertEqual(len(invites), 1)
            self.assertEqual(invites[0].status, "pending")
            self.assertEqual(invites[0].token_hash, "old-hash")

    async def test_success_commits_invitation_only_after_provider_accepts_mail(self):
        provider = SimpleNamespace(send=AsyncMock())
        with patch.object(mail.app_config, "settings", SimpleNamespace(is_production=True)), \
                patch.object(mail, "smtp_ready", return_value=True), \
                patch("app.services.mailings.provider.get_email_provider", return_value=provider):
            result = await self.client.post("/api/v1/users", json={"email": MESSAGE["to"], "first_name": "Member"})
        self.assertEqual(result.status_code, 202, result.text)
        self.assertTrue(result.json()["invited"])
        provider.send.assert_awaited_once()
        async with self.sessions() as db:
            invites = (await db.execute(select(m.OrganizationInvitation))).scalars().all()
            self.assertCountEqual([i.status for i in invites], ["revoked", "pending"])

    async def test_expiry_in_history_and_on_landing_before_cleanup(self):
        token = "expired-invitation-test-token"
        async with self.sessions() as db:
            invite = await db.get(m.OrganizationInvitation, self.invite.id)
            invite.token_hash = hash_token(token)
            invite.expires_at = datetime.now(UTC) - timedelta(seconds=1)
            await db.commit()
        history = await self.client.get("/api/v1/organizations/current/invitations?history=true")
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual([row["status"] for row in history.json()], ["expired"])
        preview = await self.client.post("/api/v1/invitations/preview", json={"token": token})
        self.assertEqual(preview.status_code, 400, preview.text)
        self.assertIn("Срок приглашения истёк", preview.json()["detail"])

    async def test_revoke_changes_history_and_disables_link(self):
        token = "revoked-invitation-test-token"
        async with self.sessions() as db:
            invite = await db.get(m.OrganizationInvitation, self.invite.id)
            invite.token_hash = hash_token(token)
            await db.commit()
        result = await self.client.delete(f"/api/v1/organizations/current/invitations/{self.invite.id}")
        self.assertEqual(result.status_code, 200, result.text)
        history = await self.client.get("/api/v1/organizations/current/invitations?history=true")
        self.assertEqual([row["status"] for row in history.json()], ["revoked"])
        preview = await self.client.post("/api/v1/invitations/preview", json={"token": token})
        self.assertEqual(preview.status_code, 400, preview.text)
        self.assertIn("приглашение отозвано", preview.json()["detail"])


if __name__ == "__main__":
    unittest.main()

