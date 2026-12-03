"""Office MCP over HTTP with real credentials, ACLs and SQL."""

import asyncio
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import tests.support.clients_world  # noqa: F401  (registers SQLite equivalents and adds apps/api to sys.path)
import httpx
from fastapi import FastAPI
from jose import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool
from starlette.routing import Route

from app import models
from app.config import settings
from app.database import get_db
from app.mcp_server import MCP_PATH, McpTransport
from app.routers import mcp_credentials
from app.security import create_access_token
from app.services import mcp_tools

CREDENTIALS = "/api/v1/mcp-credentials"
SCOPES = ["clients:read", "board:read"]
TABLES = (
    models.User, models.Organization, models.OrganizationMembership, models.MembershipModuleGrant,
    models.OrgSetting, models.Capability, models.OrganizationEntitlement, models.OrganizationSubscription,
    models.McpCredential, models.Client, models.ClientAccessGrant, models.AuditEvent,
)


class McpTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.object(settings, "auth_server_sessions", False))
        engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
        self.addAsyncCleanup(engine.dispose)
        self.sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with engine.begin() as conn:
            await conn.run_sync(
                lambda sync_conn: models.Base.metadata.create_all(sync_conn, tables=[t.__table__ for t in TABLES])
            )
        await self.seed()

        app = FastAPI()
        transport = McpTransport(self.sessions)
        ready = asyncio.Event()
        stop = asyncio.Event()

        async def run_transport():
            async with transport.server.session_manager.run():
                ready.set()
                await stop.wait()

        task = asyncio.create_task(run_transport())

        async def stop_transport():
            stop.set()
            await task

        self.addAsyncCleanup(stop_transport)
        await asyncio.wait_for(ready.wait(), timeout=5)
        app.router.routes.append(Route(MCP_PATH, endpoint=transport))
        app.include_router(mcp_credentials.router, prefix="/api/v1")

        async def db():
            async with self.sessions() as session:
                yield session

        app.dependency_overrides[get_db] = db
        self.http = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://localhost:8230"
        ))

    async def seed(self):
        async with self.sessions() as db:
            org = models.Organization(slug="org-a", name="A", status="active")
            other_org = models.Organization(slug="org-b", name="B", status="active")
            self.person = models.User(
                name="Agent owner", email="owner@example.test", password_hash="unused",
                role="manager", org_id="org-a", modules=["board", "clients"],
            )
            other_person = models.User(
                name="Teammate", email="team@example.test", password_hash="unused",
                role="manager", org_id="org-a", modules=["board", "clients"],
            )
            db.add_all([org, other_org, self.person, other_person])
            db.add_all(models.Capability(key=k, title=k, kind="module") for k in ("clients", "board"))
            await db.flush()
            self.membership = models.OrganizationMembership(
                organization_id=org.id, user_id=self.person.id, role="manager", status="active",
            )
            db.add_all([
                self.membership,
                models.OrganizationMembership(organization_id=org.id, user_id=other_person.id,
                                              role="manager", status="active"),
                models.OrganizationMembership(organization_id=other_org.id, user_id=self.person.id,
                                              role="manager", status="active"),
                models.OrgSetting(org_id="org-a", key="clients.settings", value={"visibility_mode": "own_and_granted"}),
            ])
            for scope_org in (org, other_org):
                db.add_all(models.OrganizationEntitlement(
                    organization_id=scope_org.id, capability_key=key,
                    source="manual", value_json={"enabled": True},
                ) for key in ("clients", "board"))
            await db.flush()
            db.add_all(models.MembershipModuleGrant(
                membership_id=self.membership.id, module_key=key,
            ) for key in ("clients", "board"))
            self.visible = models.Client(org_id="org-a", name="Клиент А", inn="7700123456", owner_id=self.person.id)
            self.hidden = models.Client(org_id="org-a", name="Клиент Б", inn="7700123456", owner_id=other_person.id)
            self.foreign = models.Client(org_id="org-b", name="Клиент В", inn="7700123456", owner_id=self.person.id)
            db.add_all([self.visible, self.hidden, self.foreign])
            await db.commit()
        self.employee_token = create_access_token(self.person)
        self.teammate_token = create_access_token(other_person)

    @staticmethod
    def bearer(token):
        return {"Authorization": f"Bearer {token}"}

    async def mint(self, scopes=SCOPES, status_code=201):
        response = await self.http.post(
            CREDENTIALS, headers=self.bearer(self.employee_token), json={"name": "Pilot", "scopes": scopes}
        )
        self.assertEqual(response.status_code, status_code, response.text if not response.is_success else "")
        return response.json()

    async def rpc(self, token, method="tools/list", params=None, status_code=200):
        response = await self.http.post(
            MCP_PATH,
            headers={
                **(self.bearer(token) if token else {}),
                "Accept": "application/json, text/event-stream",
                "MCP-Protocol-Version": "2025-11-25",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        )
        self.assertEqual(response.status_code, status_code, response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")
        return response.json()

    async def call(self, token, name, **arguments):
        result = await self.rpc(token, "tools/call", {"name": name, "arguments": arguments})
        self.assertIn("result", result, result)
        return result["result"]

    async def test_real_http_search_and_tasks_delegation(self):
        await self.rpc(None, status_code=401)
        await self.rpc(self.employee_token, status_code=401)
        credential = await self.mint()
        token = credential["token"]
        result = await self.rpc(token)
        self.assertEqual([tool["name"] for tool in result["result"]["tools"]], [
            "clients_search", "tasks_list_for_client",
        ])
        found = await self.call(token, "clients_search", query="7700123456")
        self.assertEqual([item["id"] for item in found["structuredContent"]["items"]], [self.visible.id])
        literal = await self.call(token, "clients_search", query="%")
        self.assertEqual(literal["structuredContent"]["items"], [])
        self.assertTrue((await self.call(token, "clients_search", query=" "))["isError"])

        requests = []

        def tasks(request):
            requests.append(request)
            ticket = request.headers["authorization"].removeprefix("Bearer ")
            claims = jwt.decode(ticket, settings.office_jwt_secret, algorithms=["HS256"],
                                audience="tasks-mcp", issuer="office-mcp")
            self.assertEqual((claims["org_id"], claims["sub"], claims["client_id"]),
                             ("org-a", self.person.id, self.visible.id))
            self.assertEqual(claims["exp"] - claims["iat"], 30)
            self.assertEqual(request.url.path, "/api/internal/mcp/client-tasks")
            return httpx.Response(200, json={"items": [{
                "id": "test-task", "title": "Open task", "status": "Новое",
                "due_date": "2026-12-10", "department": "development",
            }], "next_offset": None})

        mock_client = httpx.AsyncClient(transport=httpx.MockTransport(tasks))
        with patch.object(mcp_tools.httpx, "AsyncClient", return_value=mock_client):
            for hidden in (self.hidden, self.foreign):
                self.assertTrue((await self.call(token, "tasks_list_for_client", client_id=hidden.id))["isError"])
            task_result = await self.call(token, "tasks_list_for_client", client_id=self.visible.id)
        self.assertEqual(len(requests), 1)
        self.assertIn("/tasks?card=test-task", task_result["structuredContent"]["items"][0]["url"])
        async with self.sessions() as db:
            calls = (await db.scalars(select(models.AuditEvent).where(models.AuditEvent.action == "mcp.tool_called"))).all()
            self.assertEqual(sorted(event.meta["outcome"] for event in calls),
                             ["http_404", "http_404", "invalid_arguments", "ok", "ok", "ok"])
            self.assertTrue(all(event.entity_id == credential["id"] for event in calls))
            self.assertNotIn(token, repr([event.meta for event in calls]))

    async def test_grants_and_membership_are_live_and_credential_stays_in_its_org(self):
        scoped = await self.mint(["clients:read"])
        self.assertTrue((await self.call(
            scoped["token"], "tasks_list_for_client", client_id=self.visible.id
        ))["isError"])
        token = (await self.mint())["token"]
        async with self.sessions() as db:
            user = await db.get(models.User, self.person.id)
            user.org_id = "org-b"
            board = await db.scalar(select(models.MembershipModuleGrant).where(
                models.MembershipModuleGrant.membership_id == self.membership.id,
                models.MembershipModuleGrant.module_key == "board",
            ))
            await db.delete(board)
            await db.commit()
        tools = (await self.rpc(token))["result"]["tools"]
        self.assertEqual([tool["name"] for tool in tools], ["clients_search"])
        found = await self.call(token, "clients_search", query="7700123456")
        self.assertEqual([item["id"] for item in found["structuredContent"]["items"]], [self.visible.id])
        async with self.sessions() as db:
            membership = await db.get(models.OrganizationMembership, self.membership.id)
            membership.status = "suspended"
            await db.commit()
        await self.rpc(token, status_code=401)

    async def test_credential_management_and_expiry(self):
        credential = await self.mint()
        token = credential["token"]
        path = f"{CREDENTIALS}/{credential['id']}"
        listed = await self.http.get(CREDENTIALS, headers=self.bearer(self.employee_token))
        self.assertEqual(listed.json()[0]["id"], credential["id"])
        self.assertNotIn(token, listed.text)
        forbidden = await self.http.delete(path, headers=self.bearer(self.teammate_token))
        self.assertEqual(forbidden.status_code, 404)
        for _ in range(2):
            revoked = await self.http.delete(path, headers=self.bearer(self.employee_token))
            self.assertEqual(revoked.status_code, 204)
        await self.rpc(token, status_code=401)
        expiring = await self.mint()
        async with self.sessions() as db:
            row = await db.get(models.McpCredential, expiring["id"])
            self.assertEqual(len(row.token_hash), 64)
            self.assertNotEqual(row.token_hash, expiring["token"])
            row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
            await db.commit()
        await self.rpc(expiring["token"], status_code=401)
