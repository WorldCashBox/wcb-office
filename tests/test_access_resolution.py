"""Effective access contracts, including old manual grants and subscription suspension."""
import sys
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from app.services.entitlements.resolution import resolve_rows, module_keys
from app.services.entitlements import materialize
from app.workspace_policy import default_workspace_roles

NOW = datetime(2026, 11, 16, tzinfo=UTC)


def grant(key="sites", source="offering", enabled=True, until=None):
    return (SimpleNamespace(capability_key=key, source=source, value_json={"enabled": enabled},
                            valid_until=until), SimpleNamespace(kind="module", title=key))


class AccessResolutionTests(unittest.TestCase):
    def resolve(self, rows, status="active", slug="external"):
        return resolve_rows(rows, now=NOW, subscription_status=status, org_slug=slug)

    def test_manual_grants_and_overrides_have_stable_priority(self):
        rows = [grant(), grant(source="manual", enabled=False), grant(source="override", enabled=True)]
        for candidates in (rows, list(reversed(rows))):
            self.assertEqual(module_keys(self.resolve(candidates)), {"sites"})
        self.assertEqual(module_keys(self.resolve(rows[:2])), set())

    def test_expired_exception_returns_to_tariff(self):
        rows = [grant(), grant(source="override", enabled=False, until=NOW-timedelta(seconds=1))]
        self.assertEqual(self.resolve(rows)[0]["source"], "offering")
        self.assertEqual(module_keys(self.resolve(rows)), {"sites"})
        self.assertEqual(module_keys(self.resolve([grant(source="override", until=NOW)])), set())

    def test_suspended_and_cancelled_block_even_explicit_overrides(self):
        for status in ("suspended", "cancelled", "unknown"):
            result = self.resolve([grant(), grant("content", source="override")], status=status)
            self.assertEqual(module_keys(result), set())
            self.assertTrue(all(r["reason"] == "subscription_inactive" for r in result))
        for status in ("active", "grace"):
            self.assertEqual(module_keys(self.resolve([grant()], status=status)), {"sites"})

    def test_organization_gate_wins_over_any_grant(self):
        rows = [grant("knowledge", source="override"), grant()]
        self.assertEqual(module_keys(self.resolve(rows)), {"sites"})
        result = resolve_rows(rows, now=NOW, org_slug="wcb", org_status="suspended")
        self.assertEqual(module_keys(result), set())

    def test_manual_access_without_subscription_remains_supported(self):
        self.assertEqual(module_keys(self.resolve([grant(source="manual")], status=None)), {"sites"})


class WorkspaceGrantTests(unittest.IsolatedAsyncioTestCase):
    async def test_assignment_is_re_evaluated_when_tariff_gains_a_module(self):
        config = {"roles": [r.model_dump(mode="json") for r in default_workspace_roles("external")],
                  "assignments": {"u": ["developer"]}}
        db = AsyncMock()
        db.execute.return_value = SimpleNamespace(scalar_one_or_none=lambda: SimpleNamespace(value=config))
        first = await materialize.workspace_grant_keys(db, slug="external", user_id="u", entitled={"board"})
        upgraded = await materialize.workspace_grant_keys(db, slug="external", user_id="u", entitled={"board", "sites"})
        self.assertEqual(first, ({"board"}, True))
        self.assertEqual(upgraded, ({"board", "sites"}, True))

    async def test_empty_assignment_never_revives_legacy_grants(self):
        member = SimpleNamespace(role="manager", id="m", user_id="u")
        with patch.object(materialize, "workspace_grant_keys", AsyncMock(return_value=(set(), False))):
            result = await materialize.modules_for_membership(AsyncMock(), entitled={"sites"}, slug="external",
                                                             membership=member, prev_modules=["sites"])
        self.assertEqual(result, [])
