"""Bell served from Notify: response mapping and the on/off switch; no DB needed."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.routers import notifications as router  # noqa: E402


class NotifyInboxTests(unittest.TestCase):
    def test_mapping_matches_what_the_bell_renders(self) -> None:
        out = router._notify_out(
            {
                "id": "n1",
                "producer": "office",
                "kind": "office.beget_balance",
                "title": "Beget",
                "body": "Баланс",
                "priority": "high",
                "entity_url": "/kb/counterparties/1",
                "created_at": "2026-10-28T10:00:00Z",
                "read_at": None,
                "unread": True,
            }
        )
        self.assertEqual((out.id, out.source, out.unread, out.priority), ("n1", "office", True, "high"))
        self.assertEqual(out.tags, ["office.beget_balance"])
        self.assertEqual(out.entity_url, "/kb/counterparties/1")

    def test_switch_needs_flag_and_configuration(self) -> None:
        with (
            patch.object(router.settings, "notify_inbox", True),
            patch.object(router.settings, "notify_url", "http://x"),
            patch.object(router.settings, "notify_producer_secret", "s"),
        ):
            self.assertTrue(router._from_notify())
        with (
            patch.object(router.settings, "notify_inbox", False),
            patch.object(router.settings, "notify_url", "http://x"),
            patch.object(router.settings, "notify_producer_secret", "s"),
        ):
            self.assertFalse(router._from_notify())
        with (
            patch.object(router.settings, "notify_inbox", True),
            patch.object(router.settings, "notify_url", ""),
        ):
            self.assertFalse(router._from_notify())


if __name__ == "__main__":
    unittest.main()
