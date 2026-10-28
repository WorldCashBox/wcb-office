import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.services import integration_alerts as alerts  # noqa: E402
from app.services import notification_prefs as prefs  # noqa: E402


async def _run(emit, payload):
    """Run an emitter with create_for_admins stubbed; return {kind: build(cfg-default)}."""
    seen: dict[str, object] = {}

    async def fake(db, **kw):
        build = kw.get("build")
        cfg = prefs.DEFAULTS["kinds"][kw["kind"]]
        seen[kw["kind"]] = build(cfg) if build else kw["body"]
        return []

    with (
        patch.object(alerts.notif_svc, "create_for_admins", side_effect=fake),
        patch.object(alerts, "_counterparty_url", AsyncMock(return_value=(None, None))),
    ):
        await emit(None, payload)
    return seen


class PrefsTests(unittest.TestCase):
    def test_merge_clamps_and_drops_unknown(self) -> None:
        out = prefs.merged(
            {"kinds": {"beget_balance": {"days": 9999, "bogus": 1}, "nope": {"enabled": True}}}
        )
        self.assertEqual(out["kinds"]["beget_balance"]["days"], 365)
        self.assertNotIn("nope", out["kinds"])
        self.assertFalse(out["kinds"]["regru_balance"]["enabled"])


class AlertTests(unittest.IsolatedAsyncioTestCase):
    async def test_beget_alerts_only_when_runway_is_short(self) -> None:
        # 300 ₽/мес = 10 ₽/день; 50 ₽ → 5 дн. (≤ 7): alert; 500 ₽ → 50 дн.: silent.
        low = await _run(alerts.emit_from_beget, {"account": {"balance": 50, "rate_month": 300}})
        self.assertIsNotNone(low["beget_balance"])
        ok = await _run(alerts.emit_from_beget, {"account": {"balance": 500, "rate_month": 300}})
        self.assertIsNone(ok["beget_balance"])

    async def test_regru_balance_off_by_default_domains_filtered_by_days(self) -> None:
        payload = {
            "account": {"balance": 10},
            "items": [
                {"domain": "a.ru", "days_left": 5},
                {"domain": "b.ru", "days_left": 90},
            ],
            "partial_errors": ["bills: timeout"],
        }
        seen = await _run(alerts.emit_from_regru, payload)
        self.assertIn("a.ru", seen["regru_domains"]["body"])
        self.assertNotIn("b.ru", seen["regru_domains"]["body"])
        self.assertIn("regru_errors", seen)
        self.assertFalse(prefs.DEFAULTS["kinds"]["regru_balance"]["enabled"])


if __name__ == "__main__":
    unittest.main()
