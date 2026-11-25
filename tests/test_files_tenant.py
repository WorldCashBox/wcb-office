"""Files API: Tasks attachments are open to any org, but blobs stay tenant-scoped."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from fastapi import HTTPException  # noqa: E402

from app.routers.files import _require_file_in_org, _require_org_for_entity  # noqa: E402


class FilesTenantTests(unittest.TestCase):
    def test_task_card_open_to_any_org(self) -> None:
        user = SimpleNamespace(org_id="worldcashfit")
        self.assertEqual(_require_org_for_entity(user, "task_card"), "worldcashfit")
        self.assertEqual(_require_org_for_entity(user, "kanban_card"), "worldcashfit")

    def test_kb_entities_stay_wcb_only(self) -> None:
        for entity in ("project", "resource", "counterparty"):
            with self.assertRaises(HTTPException) as ctx:
                _require_org_for_entity(SimpleNamespace(org_id="worldcashfit"), entity)
            self.assertEqual(ctx.exception.status_code, 403)
            self.assertEqual(_require_org_for_entity(SimpleNamespace(org_id="wcb"), entity), "wcb")

    def test_empty_org_rejected(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            _require_org_for_entity(SimpleNamespace(org_id=""), "task_card")
        self.assertEqual(ctx.exception.status_code, 403)

    def test_foreign_file_is_404(self) -> None:
        row = SimpleNamespace(org_id="wcb", private_chat=False)
        _require_file_in_org(row, "wcb")
        with self.assertRaises(HTTPException) as ctx:
            _require_file_in_org(row, "worldcashfit")
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
