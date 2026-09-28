"""Unit tests for temporary WCB-only module gates."""

from __future__ import annotations

import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException  # noqa: E402

from app.dependencies import require_modules  # noqa: E402
from app.security import create_access_token, decode_token  # noqa: E402
from app.tenant_gates import WCB_ONLY_MODULES, modules_for_org  # noqa: E402


class TenantGatesTests(unittest.TestCase):
    def test_modules_for_org_strips_unsafe_for_external(self) -> None:
        mods = ["board", "content", "sites", "knowledge"]
        self.assertEqual(modules_for_org(mods, org_id="wcb"), mods)
        self.assertEqual(modules_for_org(mods, org_id="partner"), ["sites"])
        self.assertEqual(modules_for_org(mods, org_id=""), [])
        self.assertIn("board", WCB_ONLY_MODULES)
        self.assertIn("knowledge", WCB_ONLY_MODULES)

    def test_access_token_strips_board_for_external_org(self) -> None:
        user = SimpleNamespace(
            id="u1",
            email="a@b.c",
            name="A",
            role="owner",
            org_id="partner",
            modules=["board", "sites"],
        )
        payload = decode_token(create_access_token(user), expected_type="access")
        self.assertEqual(payload["org_id"], "partner")
        self.assertEqual(payload["modules"], ["sites"])
        self.assertNotIn("board", payload["modules"])

    def test_template_sellable_excludes_wcb_only(self) -> None:
        from app.services.identity.offering import _template_sellable_module_ids

        ids = _template_sellable_module_ids()
        self.assertTrue(ids)
        for mid in ids:
            self.assertNotIn(mid, WCB_ONLY_MODULES)
        self.assertIn("sites", ids)

    def test_require_modules_uses_org_gates(self) -> None:
        dep = require_modules("knowledge", "board")

        async def run(user: SimpleNamespace) -> None:
            await dep(user)  # type: ignore[arg-type]

        wcb = SimpleNamespace(org_id="wcb", modules=["knowledge"])
        asyncio.run(run(wcb))

        partner = SimpleNamespace(org_id="partner", modules=["knowledge", "board", "sites"])
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(run(partner))
        self.assertEqual(ctx.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
