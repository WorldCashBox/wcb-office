import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.services.platform_sites import (  # noqa: E402
    PlatformSiteError,
    apply_create,
    apply_patch,
    normalize_origin,
    normalize_origins,
    require_org_id,
    validate_name,
    validate_site_key,
)
from app.models import PlatformSite  # noqa: E402
from types import SimpleNamespace  # noqa: E402


class PlatformSiteValidationTests(unittest.TestCase):
    def test_site_key_rules(self) -> None:
        self.assertEqual(validate_site_key("worldcashbox"), "worldcashbox")
        self.assertEqual(validate_site_key("a"), "a")
        with self.assertRaises(PlatformSiteError):
            validate_site_key("WorldCash")
        with self.assertRaises(PlatformSiteError):
            validate_site_key("-bad")
        with self.assertRaises(PlatformSiteError):
            validate_site_key("")

    def test_name_must_be_non_empty_after_strip(self) -> None:
        self.assertEqual(validate_name("  Demo  "), "Demo")
        with self.assertRaises(PlatformSiteError) as ctx:
            validate_name("   ")
        self.assertEqual(ctx.exception.detail, "Invalid name")
        with self.assertRaises(PlatformSiteError):
            apply_create(
                org_id="wcb",
                site_key="demo",
                name=" \t ",
                origins={"production": "https://example.com"},
            )
        row = PlatformSite(
            org_id="wcb",
            site_key="demo",
            name="Demo",
            origins={"production": "https://example.com"},
            active=True,
            registry_version=1,
        )
        with self.assertRaises(PlatformSiteError):
            apply_patch(row, base_registry_version=1, name="  ")

    def test_origin_normalization(self) -> None:
        self.assertEqual(
            normalize_origin("https://worldcashbox.ru/", environment="production"),
            "https://worldcashbox.ru",
        )
        self.assertEqual(
            normalize_origin("http://localhost:3000", environment="preview"),
            "http://localhost:3000",
        )
        with self.assertRaises(PlatformSiteError):
            normalize_origin("http://worldcashbox.ru", environment="production")
        with self.assertRaises(PlatformSiteError):
            normalize_origin("https://worldcashbox.ru/path", environment="production")
        with self.assertRaises(PlatformSiteError):
            normalize_origin("https://example.com?x=1", environment="preview")

    def test_invalid_and_out_of_range_ports(self) -> None:
        with self.assertRaises(PlatformSiteError) as ctx:
            normalize_origin("https://example.com:abc", environment="production")
        self.assertIn("port", ctx.exception.detail.lower())
        with self.assertRaises(PlatformSiteError) as ctx2:
            normalize_origin("https://example.com:99999", environment="preview")
        self.assertIn("port", ctx2.exception.detail.lower())

    def test_origins_object_rules(self) -> None:
        out = normalize_origins(
            {
                "preview": "https://worldcashbox.ru/",
                "production": "https://worldcashbox.ru",
            }
        )
        self.assertEqual(
            out,
            {
                "preview": "https://worldcashbox.ru",
                "production": "https://worldcashbox.ru",
            },
        )
        with self.assertRaises(PlatformSiteError):
            normalize_origins({})
        with self.assertRaises(PlatformSiteError):
            normalize_origins({"staging": "https://example.com"})

    def test_require_org_id_fail_closed(self) -> None:
        self.assertEqual(require_org_id(SimpleNamespace(org_id="wcb")), "wcb")
        with self.assertRaises(PlatformSiteError) as ctx:
            require_org_id(SimpleNamespace(org_id=""))
        self.assertEqual(ctx.exception.status_code, 403)
        with self.assertRaises(PlatformSiteError):
            require_org_id(SimpleNamespace(org_id="   "))
        with self.assertRaises(PlatformSiteError):
            require_org_id(SimpleNamespace())

    def test_patch_version_bump_and_noop(self) -> None:
        row = PlatformSite(
            org_id="wcb",
            site_key="demo",
            name="Demo",
            origins={"production": "https://example.com", "preview": "https://example.com"},
            active=True,
            registry_version=3,
        )
        changed = apply_patch(row, base_registry_version=3, name="Demo")
        self.assertFalse(changed)
        self.assertEqual(row.registry_version, 3)

        changed = apply_patch(row, base_registry_version=3, name="Demo Renamed")
        self.assertTrue(changed)
        self.assertEqual(row.registry_version, 4)
        self.assertEqual(row.name, "Demo Renamed")

        with self.assertRaises(PlatformSiteError) as ctx:
            apply_patch(row, base_registry_version=3, name="x")
        self.assertEqual(ctx.exception.detail, "registry_conflict")
        self.assertEqual(ctx.exception.status_code, 409)
        self.assertEqual(row.registry_version, 4)


if __name__ == "__main__":
    unittest.main()
