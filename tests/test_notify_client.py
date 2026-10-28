"""Office -> Notify signing matches the contract in wcb-notify/AGENTS.md; no DB needed."""

import hashlib
import hmac
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.services import notify_client  # noqa: E402


class NotifyClientTests(unittest.TestCase):
    def test_signature_covers_method_path_query_and_body(self) -> None:
        with patch.object(notify_client.settings, "notify_producer_secret", "k"):
            h = notify_client._headers("POST", "/v1/events?x=1", b'{"a":1}')
        msg = f"{h['X-Notify-Timestamp']}.POST./v1/events?x=1.".encode() + b'{"a":1}'
        self.assertEqual(h["X-Notify-Signature"], hmac.new(b"k", msg, hashlib.sha256).hexdigest())
        self.assertEqual(h["X-Notify-Producer"], "office")

    def test_forward_is_noop_when_unconfigured(self) -> None:
        with patch.object(notify_client.settings, "notify_url", ""):
            self.assertIsNone(
                notify_client.forward_event(
                    org_id="wcb", email="a@x.ru", kind="k", body="b", title=None,
                    priority="normal", entity_url=None, idempotency_key="i",
                )
            )

    def test_user_path_quotes_org_and_keeps_at_sign(self) -> None:
        self.assertEqual(
            notify_client.user_path("wcb", "A@X.ru", "/channels"), "/v1/users/wcb/a@x.ru/channels"
        )


if __name__ == "__main__":
    unittest.main()
