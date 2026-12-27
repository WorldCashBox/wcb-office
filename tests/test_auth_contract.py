import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

from jose import jwt

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.config import settings  # noqa: E402
from app.routers.users import _validate_modules  # noqa: E402
from app.security import ALGORITHM, create_access_token, decode_token  # noqa: E402
from app.services.modules import modules_for_user  # noqa: E402


class SiteChatAuthContractTests(unittest.TestCase):
    def test_access_token_has_required_audiences_and_explicit_module(self) -> None:
        user = SimpleNamespace(
            id="user-test",
            email="operator@example.test",
            name="Operator",
            role="manager",
            org_id="wcb",
            modules=["chat"],
        )

        payload = decode_token(create_access_token(user), expected_type="access")

        aud = payload["aud"]
        self.assertIn("chat", aud)
        self.assertIn("help", aud)
        self.assertIn("sites", aud)
        self.assertIn("office", aud)
        self.assertNotIn("site", aud)
        self.assertEqual(payload["modules"], ["chat"])
        self.assertNotIn("sites", payload["modules"])
        self.assertEqual(payload["org_id"], "wcb")

    def test_external_org_token_strips_wcb_only_modules(self) -> None:
        user = SimpleNamespace(
            id="user-ext",
            email="ext@example.test",
            name="Ext",
            role="owner",
            org_id="partner",
            modules=["chat", "board", "sites"],
        )
        payload = decode_token(create_access_token(user), expected_type="access")
        self.assertEqual(payload["modules"], ["board", "sites"])
        self.assertNotIn("chat", payload["modules"])

    def test_sites_module_appears_in_token_only_when_assigned(self) -> None:
        with_sites = SimpleNamespace(
            id="u1",
            email="a@example.test",
            name="A",
            role="admin",
            org_id="wcb",
            modules=["sites"],
        )
        without = SimpleNamespace(
            id="u2",
            email="b@example.test",
            name="B",
            role="manager",
            org_id="wcb",
            modules=["knowledge"],
        )
        self.assertEqual(
            decode_token(create_access_token(with_sites), expected_type="access")["modules"],
            ["sites"],
        )
        self.assertEqual(
            decode_token(create_access_token(without), expected_type="access")["modules"],
            ["knowledge"],
        )
        self.assertIn("sites", decode_token(create_access_token(with_sites), expected_type="access")["aud"])

    def test_chat_module_can_be_assigned_but_is_not_implicit(self) -> None:
        self.assertEqual(_validate_modules(["chat"], org_id="wcb"), ["chat"])
        self.assertNotIn("chat", _validate_modules([], org_id="wcb"))

    def test_help_module_is_wcb_only(self) -> None:
        self.assertEqual(_validate_modules(["help"], org_id="wcb"), ["help"])
        self.assertEqual(_validate_modules(["help"], org_id="partner"), [])

    def test_legacy_site_module_is_rejected(self) -> None:
        self.assertEqual(_validate_modules(["site"], org_id="wcb"), [])
        self.assertEqual(_validate_modules(["sites"], org_id="wcb"), ["sites"])
        self.assertEqual(_validate_modules(["site", "sites"], org_id="wcb"), ["sites"])

    def test_external_org_cannot_assign_wcb_only_modules(self) -> None:
        self.assertEqual(_validate_modules(["board", "sites"], org_id="partner"), ["board", "sites"])
        self.assertEqual(_validate_modules(["knowledge", "chat"], org_id="partner"), [])

    def test_validate_modules_strips_dogfood_before_plan_check(self) -> None:
        # Plan check is async (_validate_modules_for_plan); sync gate still strips dogfood.
        self.assertEqual(_validate_modules(["board", "knowledge"], org_id="partner"), ["board"])


    def test_modules_for_user_empty_is_fail_closed(self) -> None:
        self.assertEqual(modules_for_user([]), [])
        self.assertEqual(modules_for_user(None), [])

    def test_unknown_audience_is_rejected(self) -> None:
        token = jwt.encode(
            {
                "sub": "user-test",
                "aud": ["unknown"],
                "type": "access",
            },
            settings.office_jwt_secret,
            algorithm=ALGORITHM,
        )

        with self.assertRaisesRegex(ValueError, "Invalid audience"):
            decode_token(token, expected_type="access")


if __name__ == "__main__":
    unittest.main()
