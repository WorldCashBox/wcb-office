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
