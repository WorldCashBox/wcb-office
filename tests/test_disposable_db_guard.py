"""Unit tests for disposable Postgres URL guard."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tests.support.disposable_db import (  # noqa: E402
    DISPOSABLE_URL,
    assert_disposable_database_url,
    describe_database_url_safe,
    is_disposable_database_url,
)


class DisposableDbGuardTests(unittest.TestCase):
    def test_accepts_loopback_disposable_url(self) -> None:
        self.assertTrue(is_disposable_database_url(DISPOSABLE_URL))
        self.assertTrue(
            is_disposable_database_url(
                "postgresql+asyncpg://office:office@localhost:5435/wcb_office_test"
            )
        )
        self.assertTrue(
            is_disposable_database_url(
                "postgresql+asyncpg://office:office@[::1]:5435/wcb_office_test"
            )
        )
        assert_disposable_database_url(DISPOSABLE_URL)

    def test_rejects_remote_and_office_urls(self) -> None:
        remote = "postgresql+asyncpg://office:office@db.prod.example:5435/wcb_office_test"
        self.assertFalse(is_disposable_database_url(remote))
        self.assertFalse(
            is_disposable_database_url(
                "postgresql+asyncpg://office:office@127.0.0.1:5433/wcb_office"
            )
        )
        self.assertFalse(
            is_disposable_database_url(
                "postgresql+asyncpg://office:office@127.0.0.1:5434/wcb_office_test"
            )
        )
        with self.assertRaises(RuntimeError) as ctx:
            assert_disposable_database_url(remote)
        msg = str(ctx.exception)
        self.assertNotIn("office:office", msg)
        self.assertNotIn(remote, msg)
        self.assertIn("host=", msg)
        self.assertIn("db.prod.example", msg)

    def test_safe_describe_omits_credentials(self) -> None:
        desc = describe_database_url_safe(
            "postgresql+asyncpg://office:s3cret@127.0.0.1:5435/wcb_office_test"
        )
        self.assertNotIn("s3cret", desc)
        self.assertNotIn("office:", desc)
        self.assertIn("127.0.0.1", desc)
        self.assertIn("5435", desc)
        self.assertIn("wcb_office_test", desc)


if __name__ == "__main__":
    unittest.main()
