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
from app.tenant_gates import (  # noqa: E402
    CONTENT_PILOT_ORGS,
    WCB_ONLY_MODULES,
    module_blocked_for_org,
    modules_for_org,
)


class TenantGatesTests(unittest.TestCase):
    def test_modules_for_org_strips_unsafe_for_external(self) -> None:
        mods = ["board", "content", "sites", "knowledge"]
        self.assertEqual(modules_for_org(mods, org_id="wcb"), mods)
        self.assertEqual(modules_for_org(mods, org_id="partner"), ["board", "sites"])
        self.assertEqual(modules_for_org(mods, org_id=""), [])
        self.assertNotIn("board", WCB_ONLY_MODULES)
        self.assertIn("knowledge", WCB_ONLY_MODULES)

    def test_content_pilot_org_keeps_content(self) -> None:
        self.assertIn("msa-auto", CONTENT_PILOT_ORGS)
        self.assertIn("org", CONTENT_PILOT_ORGS)
        mods = ["board", "content", "sites", "knowledge"]
        self.assertEqual(
            modules_for_org(mods, org_id="msa-auto"),
            ["board", "content", "sites"],
        )
        self.assertEqual(
            modules_for_org(mods, org_id="org"),
            ["board", "content", "sites"],
        )
        self.assertFalse(module_blocked_for_org("content", "msa-auto"))
        self.assertFalse(module_blocked_for_org("content", "org"))
        self.assertTrue(module_blocked_for_org("knowledge", "msa-auto"))
        self.assertTrue(module_blocked_for_org("content", "partner"))

    def test_access_token_keeps_board_for_external_org(self) -> None:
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
        self.assertEqual(payload["modules"], ["board", "sites"])

    def test_access_token_keeps_content_for_pilot_org(self) -> None:
        user = SimpleNamespace(
            id="u2",
            email="msa@example.com",
            name="MSA",
            role="manager",
            org_id="msa-auto",
            modules=["content"],
        )
        payload = decode_token(create_access_token(user), expected_type="access")
        self.assertEqual(payload["org_id"], "msa-auto")
        self.assertEqual(payload["modules"], ["content"])

    def test_template_sellable_excludes_wcb_only(self) -> None:
        from app.services.identity.offering import _template_sellable_module_ids

        ids = _template_sellable_module_ids()
        self.assertTrue(ids)
        for mid in ids:
            self.assertNotIn(mid, WCB_ONLY_MODULES)
        self.assertIn("sites", ids)

    def test_require_modules_uses_org_gates(self) -> None:
        dep = require_modules("knowledge")

        async def run(user: SimpleNamespace) -> None:
            await dep(user)  # type: ignore[arg-type]

        wcb = SimpleNamespace(org_id="wcb", modules=["knowledge"])
        asyncio.run(run(wcb))

        partner = SimpleNamespace(org_id="partner", modules=["board", "sites"])
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(run(partner))
        self.assertEqual(ctx.exception.status_code, 403)

        board_dep = require_modules("board")
        asyncio.run(board_dep(SimpleNamespace(org_id="partner", modules=["board"])))  # type: ignore[arg-type]

        content_dep = require_modules("content")
        asyncio.run(content_dep(SimpleNamespace(org_id="msa-auto", modules=["content"])))  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()
