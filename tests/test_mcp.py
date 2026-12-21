"""Office MCP over HTTP with real credentials, ACLs and SQL."""

import asyncio
import base64
import hashlib
import json
import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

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
from app.mcp_urls import OAUTH_PATH, RESOURCE_METADATA_PATH, SERVER_METADATA_PATH, oauth_issuer, resource_url
from app.routers import mcp_credentials, mcp_oauth
from app.security import create_access_token
from app.services import mcp_tools

CREDENTIALS = "/api/v1/mcp-credentials"
SCOPES = ["clients:read", "board:read"]
TABLES = (
    models.User, models.Organization, models.OrganizationMembership, models.MembershipModuleGrant,
    models.OrgSetting, models.Capability, models.OrganizationEntitlement, models.OrganizationSubscription,
    models.McpCredential, models.Client, models.ClientAccessGrant, models.ClientInteraction,
    models.ClientFieldDef, models.StoredFile, models.FileLink, models.AuditEvent,
    models.McpOAuthClient, models.McpOAuthRequest, models.RateLimitBucket,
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
        app.include_router(mcp_oauth.router)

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
            self.other_membership = models.OrganizationMembership(
                organization_id=other_org.id, user_id=self.person.id, role="manager", status="active",
            )
            db.add_all([
                self.membership,
                models.OrganizationMembership(organization_id=org.id, user_id=other_person.id,
                                              role="manager", status="active"),
                self.other_membership,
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

    async def call(self, token, tool_name, **arguments):
        result = await self.rpc(token, "tools/call", {"name": tool_name, "arguments": arguments})
        self.assertIn("result", result, result)
        return result["result"]

    async def begin_oauth(self):
        registration = await self.http.post(f"{OAUTH_PATH}/register", json={
            "client_name": "Codex", "redirect_uris": ["http://127.0.0.1/callback"],
            "token_endpoint_auth_method": "none",
        })
        self.assertEqual(registration.status_code, 201, registration.text)
        verifier = "x" * 43
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        params = {
            "client_id": registration.json()["client_id"], "response_type": "code",
            "redirect_uri": "http://127.0.0.1:39133/callback", "state": "test-state",
            "code_challenge": challenge, "code_challenge_method": "S256",
            "scope": "clients:read board:read", "resource": resource_url(),
        }
        response = await self.http.get(f"{OAUTH_PATH}/authorize", params=params)
        self.assertEqual(response.status_code, 303, response.text)
        request_id = parse_qs(urlsplit(response.headers["location"]).query)["request"][0]
        return f"{OAUTH_PATH}/consent/{request_id}", params, verifier

    async def test_oauth_discover_consent_exchange_and_revoke_for_selected_org(self):
        await self.check_oauth_lifetime(False)

    async def test_oauth_until_revoked(self):
        await self.check_oauth_lifetime(True)

    async def check_oauth_lifetime(self, permanent):
        challenge = await self.http.post(MCP_PATH)
        self.assertIn(RESOURCE_METADATA_PATH, challenge.headers["www-authenticate"])
        self.assertEqual((await self.http.get(RESOURCE_METADATA_PATH)).json()["authorization_servers"], [oauth_issuer()])
        metadata = (await self.http.get(SERVER_METADATA_PATH)).json()
        self.assertEqual(metadata["code_challenge_methods_supported"], ["S256"])

        async with self.sessions() as db:
            db.add(models.MembershipModuleGrant(membership_id=self.other_membership.id, module_key="clients"))
            await db.commit()
        endpoint, params, verifier = await self.begin_oauth()
        employee = self.bearer(self.employee_token)
        origin = {"Origin": settings.issuer, **employee}
        self.assertEqual((await self.http.get(endpoint)).status_code, 401)
        consent = await self.http.get(endpoint, headers=employee)
        self.assertEqual(consent.status_code, 200, consent.text)
        org_id = self.other_membership.organization_id
        self.assertEqual(
            next(org for org in consent.json()["organizations"] if org["id"] == org_id)["scopes"], ["clients:read"],
        )
        decision = {
            "account_id": self.person.id, "action": "allow", "organization_id": org_id, "scopes": ["clients:read"],
        }
        if permanent:
            decision["until_revoked"] = True
        self.assertEqual((await self.http.post(endpoint, headers=employee, json=decision)).status_code, 403)
        escalated = await self.http.post(endpoint, headers=origin, json={**decision, "scopes": ["clients:delete"]})
        self.assertEqual(escalated.status_code, 422)
        approved = await self.http.post(endpoint, headers=origin, json=decision)
        self.assertEqual(approved.status_code, 200, approved.text)
        callback = urlsplit(approved.json()["redirect_to"])
        result = parse_qs(callback.query)
        self.assertEqual((callback.port, result["state"], result["iss"]), (39133, ["test-state"], [oauth_issuer()]))
        self.assertEqual((await self.http.post(endpoint, headers=origin, json=decision)).status_code, 410)

        data = {
            "grant_type": "authorization_code", "code": result["code"][0], "code_verifier": verifier,
            **{key: params[key] for key in ("client_id", "redirect_uri", "resource")},
        }
        for field, invalid in {"code_verifier": "z" * 43, "resource": resource_url() + "/other",
                               "redirect_uri": "http://127.0.0.1:39134/callback", "client_id": str(uuid4())}.items():
            invalid_exchange = await self.http.post(f"{OAUTH_PATH}/token", data={**data, field: invalid})
            self.assertEqual(invalid_exchange.status_code, 400)
        exchange = await self.http.post(f"{OAUTH_PATH}/token", data=data)
        self.assertEqual(exchange.status_code, 200, exchange.text)
        self.assertEqual(exchange.headers["cache-control"], "no-store")
        self.assertEqual(exchange.json()["scope"], "clients:read")
        if permanent:
            self.assertNotIn("expires_in", exchange.json())
        else:
            self.assertEqual(exchange.json()["expires_in"], 30 * 86400)
        self.assertEqual((await self.http.post(f"{OAUTH_PATH}/token", data=data)).json()["error"], "invalid_grant")
        access_token = exchange.json()["access_token"]
        found = await self.call(access_token, "clients_search", query="7700123456")
        self.assertEqual([item["id"] for item in found["structuredContent"]["items"]], [self.foreign.id])

        self.assertEqual((await self.http.get(CREDENTIALS, headers=employee)).json(), [])
        selected_org = {"organization_id": org_id}
        rows = (await self.http.get(CREDENTIALS, params=selected_org, headers=employee)).json()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["expires_at"] is None, permanent)
        self.assertNotIn("token", rows[0])
        path = f"{CREDENTIALS}/{rows[0]['id']}"
        refused = await self.http.delete(path, params=selected_org, headers=self.bearer(self.teammate_token))
        self.assertEqual(refused.status_code, 403)
        self.assertEqual((await self.http.delete(path, params=selected_org, headers=origin)).status_code, 204)
        await self.rpc(access_token, status_code=401)

    async def test_oauth_denial_and_redirect_validation(self):
        bad = await self.http.post(f"{OAUTH_PATH}/register", json={
            "redirect_uris": ["http://example.test/callback"],
        })
        self.assertEqual(bad.json()["error"], "invalid_redirect_uri")
        endpoint, params, _ = await self.begin_oauth()
        invalid = await self.http.get(f"{OAUTH_PATH}/authorize", params={
            **params, "redirect_uri": "http://127.0.0.1:39133/unregistered",
        })
        self.assertEqual(invalid.status_code, 400)
        self.assertNotIn("location", invalid.headers)

        payload = {"account_id": self.person.id, "action": "deny"}
        headers = {"Origin": settings.issuer, **self.bearer(self.employee_token)}
        denied = await self.http.post(endpoint, json=payload, headers=headers)
        self.assertEqual(denied.status_code, 200, denied.text)
        result = parse_qs(urlsplit(denied.json()["redirect_to"]).query)
        self.assertEqual(result, {"error": ["access_denied"], "iss": [oauth_issuer()], "state": ["test-state"]})
        self.assertEqual((await self.http.post(endpoint, json=payload, headers=headers)).status_code, 410)

    async def test_real_http_search_and_tasks_delegation(self):
        await self.rpc(None, status_code=401)
        await self.rpc(self.employee_token, status_code=401)
        credential = await self.mint()
        token = credential["token"]
        result = await self.rpc(token)
        self.assertEqual([tool["name"] for tool in result["result"]["tools"]], [
            "clients_search", "tasks_list_for_client", "clients_get", "tasks_list_boards", "tasks_search", "tasks_get",
            "tasks_comments", "tasks_checklist",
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
        self.assertEqual([tool["name"] for tool in tools], ["clients_search", "clients_get"])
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

    async def test_client_crud_preserves_acl_and_replays_create(self):
        read_token = (await self.mint(["clients:read"]))["token"]
        write_token = (await self.mint(["clients:write"]))["token"]
        token = (await self.mint(["clients:read", "clients:write"]))["token"]
        fields = {"request_id": "new-client", "name": "Новая компания", "inn": "7712345678"}
        self.assertTrue((await self.call(read_token, "clients_create", **fields))["isError"])
        self.assertTrue((await self.call(token, "clients_get", client_id=self.hidden.id))["isError"])
        created = (await self.call(token, "clients_create", **fields))["structuredContent"]
        repeated = (await self.call(token, "clients_create", **fields))["structuredContent"]
        self.assertEqual(created, repeated)
        self.assertTrue((await self.call(token, "clients_create", **{**fields, "name": "другая"}))["isError"])
        client_id = created["id"]
        changed = (await self.call(write_token, "clients_update", client_id=client_id,
                                   changes={"status": "lead", "name": "Обновлённая компания"}))["structuredContent"]
        self.assertEqual(changed["status"], "lead")
        self.assertTrue((await self.call(write_token, "clients_update", client_id=client_id,
                                        changes={"name": "Не сохранять", "custom": {"unknown": "x"}}))["isError"])
        self.assertEqual((await self.call(token, "clients_get", client_id=client_id))["structuredContent"]["name"],
                         "Обновлённая компания")
        self.assertTrue((await self.call(write_token, "clients_delete", client_id=client_id))["isError"])
        self.assertTrue((await self.call(token, "clients_delete", client_id=self.foreign.id))["isError"])
        self.assertTrue((await self.call(token, "clients_delete", client_id=client_id))["isError"])

    async def test_task_write_requires_explicit_scope_and_checks_client_before_delegation(self):
        write_token = (await self.mint(["board:write"]))["token"]
        token = (await self.mint(["clients:read", "board:write"]))["token"]
        fields = {"title": "Подключить кассу", "request_id": "new-task"}
        self.assertTrue((await self.call(write_token, "tasks_create", client_id=self.visible.id, **fields))["isError"])
        self.assertTrue((await self.call(token, "tasks_create", client_id=self.hidden.id, **fields))["isError"])

        calls = []

        def tasks(request):
            ticket = request.headers["authorization"].removeprefix("Bearer ")
            claims = jwt.decode(ticket, settings.office_jwt_secret, algorithms=["HS256"],
                                audience="tasks-mcp", issuer="office-mcp")
            self.assertEqual(claims["operation"], "create")
            self.assertEqual(claims["body_sha256"], hashlib.sha256(request.content).hexdigest())
            self.assertEqual(claims["org_id"], "org-a")
            calls.append(request)
            return httpx.Response(200, json={
                "id": "test-task", "title": fields["title"], "status": "Новое", "due_date": None,
                "department": "development", "column_id": "col-new", "description": None,
                "priority": 3, "estimate_min": None, "client_id": self.visible.id,
            })

        original_client = httpx.AsyncClient
        with patch.object(mcp_tools.httpx, "AsyncClient", side_effect=lambda **_: original_client(
            transport=httpx.MockTransport(tasks)
        )):
            linked = await self.call(token, "tasks_create", client_id=self.visible.id, **fields)
            unlinked = await self.call(write_token, "tasks_create", **fields)
        self.assertEqual(len(calls), 2)
        self.assertEqual(linked["structuredContent"]["client_id"], self.visible.id)
        self.assertIsNone(unlinked["structuredContent"]["client_id"])

    async def test_sites_grant_and_revocation(self):
        async with self.sessions() as db:
            membership = await db.get(models.OrganizationMembership, self.membership.id)
            membership.role = "admin"
            db.add(models.Capability(key="sites", title="Sites", kind="module"))
            await db.flush()
            db.add(models.OrganizationEntitlement(organization_id=membership.organization_id,
                   capability_key="sites", source="manual", value_json={"enabled": True}))
            user = await db.get(models.User, self.person.id)
            user.role = "admin"
            user.modules = ["sites"]
            db.add(models.MembershipModuleGrant(membership_id=membership.id, module_key="sites"))
            await db.commit()
        token = (await self.mint(["sites:chats"]))["token"]
        tools = (await self.rpc(token))["result"]["tools"]
        self.assertEqual([tool["name"] for tool in tools], ["sites_conversations"])
        with patch("app.services.mcp_sites.request", return_value={"items": []}) as request:
            result = await self.call(token, "sites_conversations", site_key="evobox")
            self.assertEqual(result["structuredContent"]["data"]["items"], [])
            request.assert_awaited_once()
        async with self.sessions() as db:
            membership = await db.get(models.OrganizationMembership, self.membership.id)
            membership.role = "manager"
            await db.commit()
        self.assertEqual((await self.rpc(token))["result"]["tools"], [])

    async def test_live_role_downgrade_removes_crud_tools(self):
        token = (await self.mint([*SCOPES, "clients:write", "board:write"]))["token"]
        async with self.sessions() as db:
            membership = await db.get(models.OrganizationMembership, self.membership.id)
            membership.role = "viewer"
            await db.commit()
        names = {tool["name"] for tool in (await self.rpc(token))["result"]["tools"]}
        self.assertIn("tasks_get", names)
        self.assertIn("clients_get", names)
        self.assertFalse({"clients_create", "clients_delete", "tasks_update", "tasks_delete"} & names)
        self.assertTrue((await self.call(token, "clients_delete", client_id=self.visible.id))["isError"])

    async def test_retired_delete_permissions_cannot_be_granted_or_used(self):
        for scope in ("clients:delete", "board:delete"):
            await self.mint([scope], status_code=422)
            for url in (RESOURCE_METADATA_PATH, SERVER_METADATA_PATH):
                self.assertNotIn(scope, (await self.http.get(url)).json()["scopes_supported"])
        credential = await self.mint()
        async with self.sessions() as db:
            row = await db.get(models.McpCredential, credential["id"])
            row.scopes = [*SCOPES, "board:delete", "clients:delete"]
            await db.commit()
        listed = await self.http.get(CREDENTIALS, headers=self.bearer(self.employee_token))
        self.assertEqual(set(listed.json()[0]["scopes"]), set(SCOPES))
        token = credential["token"]
        for name, args in [("tasks_delete", {"task_id": "example"}), ("clients_delete", {"client_id": self.visible.id})]:
            self.assertTrue((await self.call(token, name, **args))["isError"])
        self.assertFalse((await self.call(token, "clients_get", client_id=self.visible.id)).get("isError"))

    async def test_selected_organization_and_account_for_manual_token(self):
        org = self.other_membership.organization_id
        async with self.sessions() as db:
            db.add(models.MembershipModuleGrant(membership_id=self.other_membership.id, module_key="clients"))
            await db.commit()
        headers = self.bearer(self.employee_token)
        url = f"{CREDENTIALS}/permissions?organization_id={org}"
        rights = (await self.http.get(url, headers=headers)).json()
        self.assertEqual(rights, {"account_id": self.person.id, "scopes": ["clients:read", "clients:write"]})
        self.assertEqual((await self.http.get(url, headers=self.bearer(self.teammate_token))).status_code, 403)
        data = {**rights, "scopes": ["clients:read"], "name": "Agent", "organization_id": org, "expires_in_days": 7}
        for change, code in [({"scopes": ["board:read"]}, 403), ({"account_id": str(uuid4())}, 409),
                             ({"expires_in_days": 91}, 422)]:
            self.assertEqual((await self.http.post(CREDENTIALS, headers=headers, json={**data, **change})).status_code, code)
        response = await self.http.post(CREDENTIALS, headers=headers, json=data)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.headers["cache-control"], "no-store")
        result = await self.call(response.json()["token"], "clients_search", query="7700123456")
        self.assertEqual([item["id"] for item in result["structuredContent"]["items"]], [self.foreign.id])

    async def test_task_read_filters_and_detail_pages(self):
        token = (await self.mint(["board:read"]))["token"]
        client_token = (await self.mint(["clients:read"]))["token"]
        requests = []
        def tasks(request):
            claims = jwt.decode(request.headers["authorization"].removeprefix("Bearer "),
                                settings.office_jwt_secret, algorithms=["HS256"], audience="tasks-mcp")
            requests.append((claims["operation"], json.loads(request.content)))
            return httpx.Response(200, json={"items": [], "next_offset": None})

        original = httpx.AsyncClient
        with patch.object(mcp_tools.httpx, "AsyncClient", side_effect=lambda **_: original(
            transport=httpx.MockTransport(tasks)
        )):
            filters = dict(assignee="me", status="Новое", overdue=True, due_to="2026-12-01", department="engineering")
            self.assertTrue((await self.call(token, "tasks_search", **filters, due_from="2027-01-01"))["isError"])
            for name, args in [("tasks_search", filters), ("tasks_comments", {"task_id": "one"}),
                               ("tasks_checklist", {"task_id": "one"})]:
                self.assertTrue((await self.call(client_token, name, **args))["isError"])
                self.assertFalse((await self.call(token, name, **args, offset=3)).get("isError"))
        self.assertEqual([op for op, _ in requests], ["search", "comments", "checklist"])
        self.assertEqual(requests[0][1], {**filters, "limit": 20, "offset": 3})
