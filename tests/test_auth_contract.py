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


class SiteChatAuthContractTests(unittest.TestCase):
    def test_access_token_has_chat_audience_and_explicit_module(self) -> None:
        user = SimpleNamespace(
            id="user-test",
            email="operator@example.test",
            name="Operator",
            role="manager",
            org_id="org-test",
            modules=["chat"],
        )

        payload = decode_token(create_access_token(user), expected_type="access")

        self.assertEqual(
            payload["aud"],
            ["office", "hub", "kanban", "site", "chat"],
        )
        self.assertEqual(payload["modules"], ["chat"])
        self.assertEqual(payload["org_id"], "org-test")

    def test_chat_module_can_be_assigned_but_is_not_implicit(self) -> None:
        self.assertEqual(_validate_modules(["chat"]), ["chat"])
        self.assertNotIn("chat", _validate_modules([]))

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
