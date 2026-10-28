"""create() hands the inbox to Notify, and keeps a local outbox row only when Notify is down."""

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.services import notifications as svc  # noqa: E402


class FakeDb:
    def __init__(self):
        self.added = []
        self.get = AsyncMock(return_value=SimpleNamespace(email="anna@x.ru"))
        self.flush = AsyncMock()
        nested = MagicMock()
        nested.__aenter__ = AsyncMock(return_value=None)
        nested.__aexit__ = AsyncMock(return_value=False)
        self.begin_nested = MagicMock(return_value=nested)

    def add(self, obj):
        self.added.append(obj)


def notify_on():
    return (
        patch.object(svc, "get_by_idempotency", AsyncMock(return_value=None)),
        patch.object(svc.settings, "notify_inbox", True),
        patch.object(svc.notify_client, "configured", return_value=True),
    )


class CreateTests(unittest.IsolatedAsyncioTestCase):
    async def test_notify_owns_the_row_when_reachable(self) -> None:
        db = FakeDb()
        p1, p2, p3 = notify_on()
        with p1, p2, p3, patch.object(
            svc.notify_client, "send_event", AsyncMock(return_value={"id": "n-1", "created": True})
        ) as send:
            row, created = await svc.create(
                db, user_id="u1", body="b", title="t", source="beget", kind="office.beget_balance",
                org_id="wcb", idempotency_key="k",
            )
        self.assertTrue(created)
        self.assertEqual(row.id, "n-1")
        self.assertEqual(db.added, [])  # nothing stored locally
        payload = send.await_args.args[0]
        self.assertEqual(payload["recipients"], ["anna@x.ru"])
        self.assertEqual(payload["idempotency_key"], "k")

    async def test_repeat_event_reports_not_created(self) -> None:
        db = FakeDb()
        p1, p2, p3 = notify_on()
        with p1, p2, p3, patch.object(
            svc.notify_client, "send_event", AsyncMock(return_value={"id": "n-1", "created": False})
        ):
            _, created = await svc.create(db, user_id="u1", body="b", idempotency_key="k")
        self.assertFalse(created)

    async def test_outbox_row_is_kept_when_notify_is_down(self) -> None:
        db = FakeDb()
        p1, p2, p3 = notify_on()
        with p1, p2, p3, patch.object(
            svc.notify_client, "send_event", AsyncMock(side_effect=RuntimeError("down"))
        ), patch.object(svc, "ChannelRouter") as router:
            router.return_value.dispatch.return_value = []
            row, created = await svc.create(db, user_id="u1", body="b", source="beget")
        self.assertTrue(created)
        self.assertIn(row, db.added)
        self.assertIsNotNone(row.idempotency_key)  # same key the resend will use
        self.assertIsNone(row.forwarded_at)

    async def test_flag_off_keeps_the_old_behaviour(self) -> None:
        db = FakeDb()
        with patch.object(svc.settings, "notify_inbox", False), patch.object(
            svc, "ChannelRouter"
        ) as router, patch.object(svc.notify_client, "forward_event") as forward:
            router.return_value.dispatch.return_value = []
            row, _ = await svc.create(db, user_id="u1", body="b", source="x")
        self.assertIn(row, db.added)
        forward.assert_called_once()


if __name__ == "__main__":
    unittest.main()
