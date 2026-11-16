"""Real API + SQL + JWT access tests in a disposable in-memory SQLite database."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from datetime import UTC, datetime, timedelta

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
import httpx
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.pool import StaticPool

from app import models as m
from app.database import get_db
from app.dependencies import settings
from app.routers import auth, platform_entitlements, workspaces, users, platform_sites
from app.security import create_access_token
from app.services.entitlements.materialize import put_subscription


@compiles(JSONB, "sqlite")
def sqlite_json(*args, **kwargs):
    return "JSON"


TABLES = [m.User, m.Organization, m.OrganizationMembership, m.MembershipModuleGrant,
          m.OrgSetting, m.AuditEvent, m.Capability, m.Offering, m.OfferingItem,
          m.OrganizationSubscription, m.OrganizationEntitlement, m.PlatformSite]


class AccessApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.engine.begin() as conn:
            await conn.run_sync(lambda c: m.Base.metadata.create_all(c, tables=[t.__table__ for t in TABLES]))
        self.app = FastAPI()
        for router in (auth.router, platform_entitlements.platform_router, platform_entitlements.client_router,
                       workspaces.router, users.router, platform_sites.router):
            self.app.include_router(router, prefix="/api/v1")

        async def db():
            async with self.sessions() as session:
                yield session
        self.app.dependency_overrides[get_db] = db
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url="http://test", trust_env=False)
        self.sessions_patch = patch.object(settings, "auth_server_sessions", False)
        self.sessions_patch.start()
        async with self.sessions() as db:
            self.wcb = m.Organization(name="WCB", slug="wcb", status="active")
            self.org = m.Organization(name="External", slug="external", status="active")
            self.tariff = m.Offering(name="Custom", status="active", is_default_signup=True)
            db.add_all([self.wcb, self.org, self.tariff])
            await db.flush()
            self.admin = m.User(email="admin@example.test", name="Admin", role="admin", org_id="wcb",
                                password_hash="unused", modules=[])
            self.owner = m.User(email="owner@example.test", name="Owner", role="admin", org_id="external",
                                password_hash="unused", modules=["sites", "board"])
            self.developer = m.User(email="dev@example.test", name="Developer", role="manager", org_id="external",
                                    password_hash="unused", modules=[])
            db.add_all([self.admin, self.owner, self.developer])
            for key in ("sites", "board", "content", "knowledge"):
                db.add(m.Capability(key=key, kind="module", title=key))
            await db.flush()
            for person, org, role in ((self.admin, self.wcb, "owner"), (self.owner, self.org, "owner"),
                                      (self.developer, self.org, "manager")):
                db.add(m.OrganizationMembership(user_id=person.id, organization_id=org.id, role=role, status="active"))
            db.add(m.OfferingItem(offering_id=self.tariff.id, capability_key="board", value_json={"enabled": True}))
            db.add(m.OfferingItem(offering_id=self.tariff.id, capability_key="sites", value_json={"enabled": True}))
            from app.workspace_policy import default_workspace_roles
            db.add(m.OrgSetting(org_id="external", key="workspace.configuration", value={
                "version": 1, "roles": [r.model_dump(mode="json") for r in default_workspace_roles("external")],
                "assignments": {self.developer.id: ["developer"], self.owner.id: ["administrator"]}}))
            await db.flush()
            await put_subscription(db, self.org.id, offering_id=self.tariff.id)
            await db.commit()
        self.headers = {p.id: {"Authorization": "Bearer " + create_access_token(p)}
                        for p in (self.admin, self.owner, self.developer)}

    async def asyncTearDown(self):
        self.sessions_patch.stop()
        await self.client.aclose()
        await self.engine.dispose()

    async def call(self, person, method, path, expected=200, **kwargs):
        res = await self.client.request(method, "/api/v1" + path, headers=self.headers[person.id], **kwargs)
        self.assertEqual(res.status_code, expected, res.text)
        return res.json() if res.content else None

    @property
    def org_path(self):
        return f"/platform/organizations/{self.org.id}"

    async def test_suspend_and_resume_rechecks_old_jwt_and_preserves_assignments(self):
        for state in ("suspended", "cancelled", "grace", "active"):
            await self.call(self.admin, "PUT", self.org_path + "/subscription",
                            json={"offering_id": self.tariff.id, "status": state})
            modules = (await self.call(self.developer, "GET", "/auth/me"))["modules"]
            self.assertEqual(set(modules), {"sites", "board"} if state in ("active", "grace") else set())
            await self.call(self.developer, "GET", "/platform/sites", expected=200 if modules else 403)
            detail = await self.call(self.admin, "GET", self.org_path + "/entitlements")
            self.assertEqual(set(detail["modules"]), set(modules))
            dev = next(p for p in detail["people"] if p["id"] == self.developer.id)
            self.assertEqual(dev["workspaces"], ["Разработчик"])
            self.assertEqual(set(dev["modules"]), set(modules))

    async def test_tariff_edits_propagate_preserving_exception_and_default_signup(self):
        await self.call(self.admin, "PUT", self.org_path + "/overrides/sites", json={"value_json": {"enabled": False}})
        await self.call(self.admin, "PATCH", f"/platform/offerings/{self.tariff.id}", json={
            "items": [{"capability_key": key, "value_json": {"enabled": True}} for key in ("sites", "content")]})
        detail = await self.call(self.admin, "GET", self.org_path + "/entitlements")
        self.assertEqual(detail["modules"], ["content"])
        self.assertEqual(detail["organization"]["subscription"]["source"], "manual")
        async with self.sessions() as db:
            from app.services.identity.offering import ensure_default_signup_offering
            await ensure_default_signup_offering(db)
            await db.commit()
            keys = (await db.execute(select(m.OfferingItem.capability_key).where(
                m.OfferingItem.offering_id == self.tariff.id))).scalars().all()
            self.assertEqual(set(keys), {"sites", "content"})
        await self.call(self.admin, "DELETE", self.org_path + "/overrides/sites", expected=204)
        me = await self.call(self.developer, "GET", "/auth/me")
        self.assertEqual(me["modules"], ["sites"])

    async def test_expired_exception_falls_back_and_manual_grant_can_be_reset(self):
        past = (datetime.now(UTC) - timedelta(days=1)).isoformat()
        await self.call(self.admin, "PUT", self.org_path + "/overrides/sites", json={
            "value_json": {"enabled": False}, "valid_until": past})
        self.assertIn("sites", (await self.call(self.owner, "GET", "/auth/me"))["modules"])
        async with self.sessions() as db:
            db.add(m.OrganizationEntitlement(organization_id=self.org.id, capability_key="content",
                                            source="manual", value_json={"enabled": True}))
            await db.commit()
        self.assertIn("content", (await self.call(self.owner, "GET", "/entitlements/current"))["modules"])
        await self.call(self.admin, "DELETE", self.org_path + "/overrides/content", expected=204)
        self.assertNotIn("content", (await self.call(self.owner, "GET", "/auth/me"))["modules"])

    async def test_external_admin_cannot_manage_platform_or_enable_internal_modules(self):
        await self.call(self.owner, "GET", self.org_path + "/entitlements", expected=403)
        await self.call(self.owner, "PUT", self.org_path + "/subscription", expected=403,
                        json={"offering_id": self.tariff.id, "status": "active"})
        await self.call(self.admin, "PUT", self.org_path + "/overrides/knowledge", expected=400,
                        json={"value_json": {"enabled": True}})
        await self.call(self.developer, "GET", "/workspaces/configuration", expected=403)

    async def test_administrator_workspace_shows_new_modules(self):
        await self.call(self.admin, "PUT", self.org_path + "/overrides/content", json={"value_json": {"enabled": True}})
        workspace = await self.call(self.owner, "GET", "/workspaces/current")
        self.assertIn("content", workspace["visible_modules"])

    async def test_workspace_edit_recalculates_employee_access(self):
        config = (await self.call(self.owner, "GET", "/workspaces/configuration"))["configuration"]
        config["assignments"][self.developer.id] = []
        await self.call(self.owner, "PUT", "/workspaces/configuration", json=config)
        self.assertEqual((await self.call(self.developer, "GET", "/auth/me"))["modules"], [])

    async def test_tariff_validation_returns_errors_without_changing_access(self):
        from uuid import uuid4
        await self.call(self.admin, "PATCH", f"/platform/offerings/{uuid4()}", expected=404,
                        json={"items": []})
        await self.call(self.admin, "PATCH", f"/platform/offerings/{self.tariff.id}", expected=400,
                        json={"status": "bad-status"})
        await self.call(self.admin, "PATCH", f"/platform/offerings/{self.tariff.id}", expected=400,
                        json={"name": "  "})
        self.assertEqual(set((await self.call(self.owner, "GET", "/auth/me"))["modules"]), {"board", "sites"})

    async def test_tasks_gets_current_claims_without_extending_token_lifetime(self):
        from app.security import decode_token
        context = await self.call(self.developer, "GET", "/workspaces/tasks-context")
        claims = decode_token(context["access_token"], expected_type="access")
        original = decode_token(self.headers[self.developer.id]["Authorization"][7:], expected_type="access")
        self.assertEqual(set(claims["modules"]), {"board", "sites"})
        self.assertLessEqual(claims["exp"], original["exp"])
        await self.call(self.admin, "PUT", self.org_path + "/subscription",
                        json={"offering_id": self.tariff.id, "status": "suspended"})
        await self.call(self.developer, "GET", "/workspaces/tasks-context", expected=403)

    async def test_workspace_edit_preserves_independent_grants_but_removes_old_role_rights(self):
        async with self.sessions() as db:
            member = (await db.execute(select(m.OrganizationMembership).where(
                m.OrganizationMembership.user_id == self.developer.id))).scalar_one()
            for key in ("board", "sites", "content"):
                db.add(m.MembershipModuleGrant(membership_id=member.id, module_key=key))
            await db.commit()
        await self.call(self.admin, "PUT", self.org_path + "/overrides/content", json={"value_json": {"enabled": True}})
        self.assertEqual(set((await self.call(self.developer, "GET", "/auth/me"))["modules"]), {"board", "sites", "content"})
        config = (await self.call(self.owner, "GET", "/workspaces/configuration"))["configuration"]
        developer = next(r for r in config["roles"] if r["key"] == "developer")
        developer["permissions"].pop("sites")
        developer["defaults"]["modules"] = ["board"]
        await self.call(self.owner, "PUT", "/workspaces/configuration", json=config)
        self.assertEqual(set((await self.call(self.developer, "GET", "/auth/me"))["modules"]), {"board", "content"})

    async def test_legacy_member_without_grants_recovers_after_suspension(self):
        async with self.sessions() as db:
            config = (await db.execute(select(m.OrgSetting).where(m.OrgSetting.org_id == "external"))).scalar_one()
            value = dict(config.value)
            value["assignments"] = {self.owner.id: ["administrator"]}
            config.value = value
            developer = await db.get(m.User, self.developer.id)
            developer.modules = ["board", "sites"]
            await db.commit()
        for status in ("suspended", "active"):
            await self.call(self.admin, "PUT", self.org_path + "/subscription",
                            json={"offering_id": self.tariff.id, "status": status})
            expected = set() if status == "suspended" else {"board", "sites"}
            self.assertEqual(set((await self.call(self.developer, "GET", "/auth/me"))["modules"]), expected)
