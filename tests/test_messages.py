"""Chat helpers: task-event HMAC verification and thread keys (no DB)."""

from __future__ import annotations

import hashlib
import hmac
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException  # noqa: E402

from app.config import settings  # noqa: E402
from app.routers import messages  # noqa: E402

SECRET = "unit-test-events-secret"


def _sign(raw: bytes, ts: int, secret: str = SECRET) -> str:
    return hmac.new(secret.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()


class TaskEventSignatureTests(unittest.TestCase):
    def setUp(self) -> None:
        self._prev = settings.tasks_events_secret
        settings.tasks_events_secret = SECRET

    def tearDown(self) -> None:
        settings.tasks_events_secret = self._prev

    def test_valid_signature_passes(self) -> None:
        raw, ts = b'{"a":1}', int(time.time())
        messages._verify_signature(raw, str(ts), _sign(raw, ts))

    def test_wrong_secret_rejected(self) -> None:
        raw, ts = b'{"a":1}', int(time.time())
        with self.assertRaises(HTTPException) as ctx:
            messages._verify_signature(raw, str(ts), _sign(raw, ts, "other"))
        self.assertEqual(ctx.exception.status_code, 401)

    def test_tampered_body_rejected(self) -> None:
        ts = int(time.time())
        sig = _sign(b'{"a":1}', ts)
        with self.assertRaises(HTTPException) as ctx:
            messages._verify_signature(b'{"a":2}', str(ts), sig)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_stale_timestamp_rejected(self) -> None:
        raw, ts = b"{}", int(time.time()) - 3600
        with self.assertRaises(HTTPException) as ctx:
            messages._verify_signature(raw, str(ts), _sign(raw, ts))
        self.assertEqual(ctx.exception.status_code, 401)

    def test_missing_headers_rejected(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            messages._verify_signature(b"{}", None, None)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_unconfigured_secret_disables_endpoint(self) -> None:
        settings.tasks_events_secret = ""
        raw, ts = b"{}", int(time.time())
        with self.assertRaises(HTTPException) as ctx:
            messages._verify_signature(raw, str(ts), _sign(raw, ts, ""))
        self.assertEqual(ctx.exception.status_code, 503)


class ThreadHelperTests(unittest.TestCase):
    def test_direct_key_is_symmetric(self) -> None:
        self.assertEqual(messages._direct_key("b", "a"), messages._direct_key("a", "b"))

    def test_preview_by_kind(self) -> None:
        self.assertEqual(messages._preview("voice", ""), "Голосовое сообщение")
        self.assertEqual(messages._preview("file", ""), "Файл")
        self.assertEqual(messages._preview("file", "акт.pdf"), "акт.pdf")
        self.assertEqual(len(messages._preview("text", "x" * 500)), 120)

    def test_event_schema_rejects_unknown_type(self) -> None:
        with self.assertRaises(ValueError):
            messages.TaskEventIn(
                event_id="e1",
                type="deleted",
                actor_email="a@x.ru",
                recipient_email="b@x.ru",
                card_id="c1",
            )


if __name__ == "__main__":
    unittest.main()
