import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.fio import apply_fio, format_fio, split_fio  # noqa: E402


class FioHelpersTests(unittest.TestCase):
    def test_split_full_fio(self) -> None:
        self.assertEqual(
            split_fio("Лаумец Дмитрий Михайлович"),
            ("Лаумец", "Дмитрий", "Михайлович"),
        )

    def test_split_two_parts(self) -> None:
        self.assertEqual(split_fio("Шутов Иван"), ("Шутов", "Иван", ""))

    def test_split_single_is_first_name(self) -> None:
        self.assertEqual(split_fio("Админ"), ("", "Админ", ""))

    def test_format_fio(self) -> None:
        self.assertEqual(
            format_fio("Лаумец", "Дмитрий", "Михайлович"),
            "Лаумец Дмитрий Михайлович",
        )
        self.assertEqual(format_fio("", "Админ", ""), "Админ")

    def test_apply_fio_updates_display_name(self) -> None:
        user = SimpleNamespace(last_name="", first_name="", middle_name="", name="")
        changed = apply_fio(
            user,
            last_name="Лаумец",
            first_name="Дмитрий",
            middle_name="Михайлович",
        )
        self.assertEqual(user.name, "Лаумец Дмитрий Михайлович")
        self.assertIn("first_name", changed)
        self.assertIn("name", changed)


if __name__ == "__main__":
    unittest.main()
