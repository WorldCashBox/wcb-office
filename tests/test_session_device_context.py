"""Each device session keeps its own org, role and modules; no DB needed."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import inspect  # noqa: E402

from app.models import OrganizationMembership, User  # noqa: E402
from app.services.entitlements import materialize  # noqa: E402
from app.session_context import project_device_context  # noqa: E402


def _user() -> User:
    return User(
        id="u1",
        email="a@example.com",
        name="A",
        role="viewer",
        org_id="org-b",
        modules=["board"],
    )


class ProjectDeviceContextTests(unittest.TestCase):
    def test_sets_device_values_on_user(self) -> None:
        user = _user()
        project_device_context(user, org_slug="org-a", role="admin", modules=["board", "finance"])
        self.assertEqual(user.org_id, "org-a")
        self.assertEqual(user.role, "admin")
        self.assertEqual(user.modules, ["board", "finance"])

    def test_projection_is_not_a_pending_change(self) -> None:
        # A request that only projects must not UPDATE the shared user row.
        user = _user()
        project_device_context(user, org_slug="org-a", role="admin", modules=["board"])
        state = inspect(user)
        for key in ("org_id", "role", "modules"):
            self.assertFalse(state.attrs[key].history.has_changes(), key)

    def test_explicit_switch_is_still_a_change(self) -> None:
        # switch_organization assigns org_id on purpose; that write must persist.
        user = _user()
        project_device_context(user, org_slug="org-a", role="admin", modules=[])
        user.org_id = "org-c"
        self.assertTrue(inspect(user).attrs["org_id"].history.has_changes())


class ModulesForMembershipTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        patcher = patch.object(materialize, "workspace_grant_keys", AsyncMock(return_value=None))
        self.workspace_grants = patcher.start()
        self.addCleanup(patcher.stop)

    def _member(self, role: str = "manager") -> OrganizationMembership:
        return OrganizationMembership(id="m1", organization_id="o1", user_id="u1", role=role, status="active")

    async def test_admin_gets_all_entitled_modules(self) -> None:
        with patch.object(materialize, "_membership_grant_keys", AsyncMock(return_value=set())):
            modules = await materialize.modules_for_membership(
                None,
                entitled={"board", "sites"},
                slug="org-a",
                membership=self._member("owner"),
                prev_modules=["board"],
            )
        self.assertEqual(modules, ["board", "sites"])

    async def test_member_with_grants_gets_grants_intersect_entitled(self) -> None:
        with patch.object(materialize, "_membership_grant_keys", AsyncMock(return_value={"board"})):
            modules = await materialize.modules_for_membership(
                None,
                entitled={"board", "sites"},
                slug="org-a",
                membership=self._member(),
                prev_modules=["sites"],
            )
        self.assertEqual(modules, ["board"])

    async def test_member_without_grants_keeps_previous_modules_in_same_org(self) -> None:
        with patch.object(materialize, "_membership_grant_keys", AsyncMock(return_value=set())):
            modules = await materialize.modules_for_membership(
                None,
                entitled={"board", "sites"},
                slug="org-a",
                membership=self._member(),
                prev_modules=["board", "sites"],
            )
        self.assertEqual(modules, ["board", "sites"])

    async def test_wcb_only_modules_are_not_carried_into_external_org(self) -> None:
        with patch.object(materialize, "_membership_grant_keys", AsyncMock(return_value=set())):
            modules = await materialize.modules_for_membership(
                None,
                entitled={"board", "finance"},
                slug="org-a",
                membership=self._member(),
                prev_modules=["finance"],
            )
        self.assertEqual(modules, [])


if __name__ == "__main__":
    unittest.main()
