import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from fastapi import HTTPException
from app.routers import workspaces as api
from app.workspace_policy import default_workspace_roles


class ConfigurationTests(unittest.TestCase):
    def test_non_admin_developer_cannot_manage_workspace_configuration(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.dependencies import get_current_user

        app = FastAPI()
        app.include_router(api.router)
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
            id="developer", org_id="worldcashfit", role="manager", modules=["board", "sites"]
        )
        with TestClient(app) as client:
            self.assertEqual(client.get("/workspaces/configuration").status_code, 403)
            self.assertEqual(client.put("/workspaces/configuration", json={"roles": []}).status_code, 403)

    def test_cross_organization_role_rejected(self):
        with self.assertRaises(HTTPException):
            api.validate_configuration(api.Configuration(roles=default_workspace_roles("other")), "wcb", set())

    def test_foreign_user_assignment_rejected(self):
        config = api.Configuration(roles=default_workspace_roles("wcb"), assignments={"outsider": ["leader"]})
        with self.assertRaises(HTTPException):
            api.validate_configuration(config, "wcb", {"u1"})

    def test_missing_role_rejected(self):
        config = api.Configuration(roles=default_workspace_roles("wcb"), assignments={"u1": ["missing"]})
        with self.assertRaises(HTTPException):
            api.validate_configuration(config, "wcb", {"u1"})


class SelectionTests(unittest.IsolatedAsyncioTestCase):
    async def test_people_assignment_joins_callers_transaction(self):
        db = AsyncMock()
        db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: SimpleNamespace(id="org"))
        row = SimpleNamespace(value=None, updated_by=None)
        config = api.Configuration(version=4, roles=default_workspace_roles("wcb"), assignments={"u2": ["manager"]})
        with patch.object(api, "configuration", AsyncMock(return_value=(row, config))), patch.object(api, "member_ids", AsyncMock(return_value={"u1", "u2"})), patch.object(api.audit, "record", AsyncMock()):
            await api.assign_user_workspaces(db, slug="wcb", user_id="u1", roles=["leader", "leader"], actor=SimpleNamespace(id="admin"))
        self.assertEqual(row.value["assignments"], {"u1": ["leader"], "u2": ["manager"]})
        self.assertEqual(row.value["version"], 5)
        db.commit.assert_not_awaited()

    async def test_people_assignment_rejects_foreign_member(self):
        db = AsyncMock()
        db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: SimpleNamespace(id="org"))
        config = api.Configuration(roles=default_workspace_roles("wcb"))
        with patch.object(api, "configuration", AsyncMock(return_value=(None, config))), patch.object(api, "member_ids", AsyncMock(return_value={"u1"})):
            with self.assertRaises(HTTPException):
                await api.assign_user_workspaces(db, slug="wcb", user_id="outsider", roles=["leader"], actor=SimpleNamespace(id="admin"))
        db.commit.assert_not_awaited()

    async def test_unassigned_workspace_cannot_be_selected(self):
        db = AsyncMock()
        policy = SimpleNamespace(roles=[SimpleNamespace(key="developer")])
        with patch.object(api, "current_workspace", AsyncMock(return_value=policy)):
            with self.assertRaises(HTTPException) as error:
                await api.select_workspace(api.Selection(role="leader"), SimpleNamespace(id="u1", org_id="wcb"), db)
        self.assertEqual(error.exception.status_code, 403)
        db.commit.assert_not_awaited()

    async def test_stale_version_cannot_overwrite_configuration(self):
        db = AsyncMock()
        db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: SimpleNamespace(id="org"))
        previous = api.Configuration(version=3, roles=default_workspace_roles("wcb"))
        with patch.object(api, "configuration", AsyncMock(return_value=(None, previous))):
            with self.assertRaises(HTTPException) as error:
                await api.put_configuration(api.Configuration(version=2, roles=[]), SimpleNamespace(id="u1", org_id="wcb"), db)
        self.assertEqual(error.exception.status_code, 409)
        db.commit.assert_not_awaited()


class ModulesFromWorkspacesTests(unittest.IsolatedAsyncioTestCase):
    async def test_external_developer_grants_only_tasks_and_sites(self):
        from app.routers import users
        config = api.Configuration(roles=default_workspace_roles("worldcashfit"))
        with patch.object(users, "workspace_configuration", AsyncMock(return_value=(None, config))), \
             patch.object(users, "_plan_module_ids", AsyncMock(return_value={"board", "sites", "content", "clients"})):
            modules = await users._modules_from_workspaces(AsyncMock(), org_id="worldcashfit", roles=["developer"])
        self.assertEqual(modules, ["board", "sites"])

    async def test_modules_come_from_assigned_workspaces_within_plan(self):
        from app.routers import users
        config = api.Configuration(roles=default_workspace_roles("wcb"))
        with patch.object(users, "workspace_configuration", AsyncMock(return_value=(None, config))), \
             patch.object(users, "_plan_module_ids", AsyncMock(return_value={"board", "deals", "sites"})):
            modules = await users._modules_from_workspaces(AsyncMock(), org_id="wcb", roles=["manager"])
        self.assertEqual(modules, ["board", "deals"])


class TasksContextTests(unittest.TestCase):
    def decode(self, token):
        from jose import jwt
        from app.config import settings
        return jwt.decode(token, settings.office_jwt_secret, algorithms=["HS256"], audience="tasks-workspace")

    def test_only_leadership_may_pick_department(self):
        from app.security import create_tasks_workspace_token as sign
        self.assertEqual(self.decode(sign("u1", "leader", "marketing"))["department"], "marketing")
        self.assertIsNone(self.decode(sign("u1", "engineer", "marketing"))["department"])
        self.assertIsNone(self.decode(sign("u1", "leader", "unknown"))["department"])

    def test_context_is_bound_to_user(self):
        from app.security import create_tasks_workspace_token as sign
        self.assertEqual(self.decode(sign("u1", "engineer", None))["sub"], "u1")
