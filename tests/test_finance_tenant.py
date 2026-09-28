"""Finance refresh must assert WCB org before calling providers."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException  # noqa: E402

from app.routers import finance as finance_mod  # noqa: E402
from app.user_out import user_out  # noqa: E402


class FinanceRefreshAssertOrderTests(unittest.TestCase):
    def test_non_wcb_admin_denied_before_refresh_providers(self) -> None:
        user = SimpleNamespace(id="u1", org_id="partner", role="admin", email="a@b.c", name="A")
        db = AsyncMock()

        async def run() -> None:
            with patch.object(
                finance_mod.finance_svc,
                "refresh_providers",
                new_callable=AsyncMock,
            ) as refresh:
                with self.assertRaises(HTTPException) as ctx:
                    await finance_mod.finance_refresh(user=user, db=db)  # type: ignore[arg-type]
                self.assertEqual(ctx.exception.status_code, 403)
                refresh.assert_not_called()

        asyncio.run(run())


class UserOutOrgStripTests(unittest.TestCase):
    def test_external_org_user_out_keeps_board_strips_knowledge(self) -> None:
        user = SimpleNamespace(
            id="u1",
            email="ext@example.com",
            name="Ext",
            first_name="Ext",
            last_name="",
            phone="",
            role="admin",
            org_id="partner",
            modules=["board", "knowledge", "sites"],
            created_at=None,
            updated_at=None,
            deleted_at=None,
        )
        out = user_out(user)  # type: ignore[arg-type]
        self.assertEqual(out.org_id, "partner")
        self.assertIn("sites", out.modules)
        self.assertIn("board", out.modules)
        self.assertNotIn("knowledge", out.modules)


if __name__ == "__main__":
    unittest.main()
