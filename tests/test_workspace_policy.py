"""Policy tests need no database or credentials."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from pydantic import ValidationError

from app.workspace_policy import (
    WorkspaceRole, default_workspace_roles, legacy_role_for_workspaces, resolve_workspace_policy,
)


class WorkspacePolicyTests(unittest.TestCase):
    def resolve(self, assigned, active=None, entitled=None, org="wcb"):
        return resolve_workspace_policy(
            organization=org, catalog=default_workspace_roles(org), assigned=assigned,
            active_role=active,
            entitled_modules=entitled if entitled is not None else {"board", "chat", "knowledge", "sites", "content", "analytics"},
        )

    def test_danil_can_switch_without_losing_leadership_rights(self):
        engineer = self.resolve(["leader", "manager", "engineer"], "engineer")
        leader = self.resolve(["leader", "manager", "engineer"], "leader")
        self.assertEqual(engineer.permissions, leader.permissions)
        self.assertEqual(engineer.defaults.tasks_view, "table")
        self.assertNotIn("analytics", engineer.visible_modules)
        self.assertIn("analytics", leader.visible_modules)
        self.assertTrue(engineer.allows("knowledge", "secrets"))
        self.assertTrue(engineer.allows_organization("manage_members"))

    def test_developers_and_engineers_read_chat_without_sending(self):
        for key in ("developer", "engineer"):
            with self.subTest(role=key):
                policy = self.resolve([key])
                self.assertTrue(policy.allows("chat", "read"))
                self.assertFalse(policy.allows("chat", "send"))
                self.assertFalse(policy.allows("knowledge", "secrets"))

    def test_leader_has_full_access_but_cannot_bypass_subscription(self):
        policy = self.resolve(["leader"], entitled={"knowledge"})
        self.assertTrue(policy.allows("knowledge", "secrets"))
        self.assertFalse(policy.allows("sites", "read"))

    def test_marketer_modules(self):
        policy = self.resolve(["marketer"])
        self.assertEqual(set(policy.modules), {"board", "sites", "content", "analytics"})
        self.assertFalse(policy.allows("knowledge", "read"))

    def test_intern_gets_tasks_only(self):
        policy = self.resolve(["intern"])
        self.assertEqual(set(policy.modules), {"board"})
        self.assertTrue(policy.allows("board", "write"))
        for module in ("knowledge", "deals", "clients", "chat", "sites"):
            self.assertFalse(policy.allows(module, "read"), module)
        self.assertEqual(policy.organization_actions, frozenset())
        self.assertEqual(policy.defaults.tasks_view, "board")

    def test_legacy_role_follows_workspaces(self):
        by_key = {r.key: r for r in default_workspace_roles("wcb")}
        def role(*keys, admin=False):
            return legacy_role_for_workspaces([by_key[k] for k in keys], admin=admin)
        self.assertEqual(role("intern"), "viewer")
        self.assertEqual(role(), "viewer")
        self.assertEqual(role("developer"), "manager")
        self.assertEqual(role("manager"), "manager")
        self.assertEqual(role("marketer"), "manager")
        self.assertEqual(role("intern", "developer"), "manager")
        self.assertEqual(role("administrator"), "admin")
        self.assertEqual(role("leader", "intern"), "admin")
        self.assertEqual(role("intern", admin=True), "admin")

    def test_unassigned_workspace_rejected(self):
        with self.assertRaisesRegex(ValueError, "not assigned"):
            self.resolve(["developer"], "leader")

    def test_unknown_assignment_rejected(self):
        with self.assertRaisesRegex(ValueError, "Unknown"):
            self.resolve(["missing"])

    def test_empty_assignments_give_no_access(self):
        policy = self.resolve([])
        self.assertEqual(policy.modules, ())
        self.assertIsNone(policy.active_role)
        self.assertFalse(policy.allows_organization("manage_members"))

    def test_organization_management_is_independent_of_paid_modules(self):
        policy = self.resolve(["leader"], entitled=set())
        self.assertTrue(policy.allows_organization("manage_members"))
        self.assertTrue(policy.allows_organization("manage_roles"))
        self.assertFalse(self.resolve(["manager"]).allows_organization("manage_members"))

    def test_cross_tenant_role_rejected(self):
        with self.assertRaisesRegex(ValueError, "Cross-organization"):
            resolve_workspace_policy(organization="other", catalog=default_workspace_roles("wcb"),
                                     assigned=["leader"], entitled_modules={"knowledge"})

    def test_external_org_gets_no_wcb_presets_or_internal_modules(self):
        self.assertEqual([r.key for r in default_workspace_roles("other")], ["administrator", "manager", "developer"])
        policy = self.resolve(["administrator"], org="other", entitled={"knowledge", "chat", "board", "sites"})
        self.assertEqual(set(policy.modules), {"board", "sites"})

    def test_external_developer_is_limited_to_entitled_work_modules(self):
        policy = self.resolve(["developer"], org="worldcashfit",
                              entitled={"board", "sites", "content", "clients", "knowledge", "chat"})
        self.assertEqual(set(policy.modules), {"board", "sites"})
        self.assertEqual(policy.defaults.tasks_view, "board")
        self.assertTrue(policy.allows("sites", "write"))
        self.assertFalse(policy.allows("sites", "manage"))
        self.assertFalse(policy.allows("sites", "secrets"))
        self.assertFalse(policy.allows_organization("manage_members"))
        self.assertFalse(policy.allows_organization("manage_roles"))
        limited = self.resolve(["developer"], org="worldcashfit", entitled={"board"})
        self.assertEqual(limited.modules, ("board",))

    def test_duplicate_keys_rejected(self):
        role = default_workspace_roles("wcb")[0]
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            resolve_workspace_policy(organization="wcb", catalog=[role, role], assigned=[], entitled_modules=set())

    def test_unknown_action_rejected(self):
        with self.assertRaises(ValidationError):
            WorkspaceRole(key="custom", title="Custom", organization="wcb", permissions={"board": ["execute"]})

    def test_templates_are_not_shared_mutable_state(self):
        first = default_workspace_roles("wcb")
        first[0].permissions.clear()
        self.assertTrue(default_workspace_roles("wcb")[0].permissions)


if __name__ == "__main__":
    unittest.main()
