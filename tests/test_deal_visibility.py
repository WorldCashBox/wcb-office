import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.deal_visibility import may_see_deal, person_match


class DealVisibilityTest(unittest.TestCase):
    def test_untaken_is_visible_to_everyone(self) -> None:
        self.assertTrue(may_see_deal({"takenBy": ""}, ["Анна"], False))
        self.assertTrue(may_see_deal({}, ["Анна"], False))

    def test_taken_deal_hidden_from_other_manager(self) -> None:
        doc = {"takenBy": "Марина Иванова", "messages": [{"text": "секрет"}]}
        self.assertFalse(may_see_deal(doc, ["Пётр"], False))
        self.assertTrue(may_see_deal(doc, ["Марина Иванова"], False))

    def test_patronymic_and_yo_still_match(self) -> None:
        self.assertTrue(person_match("Алёна Смирнова", "Алена Смирнова Петровна"))
        self.assertTrue(may_see_deal({"takenBy": "Алёна Смирнова"}, ["Алена Смирнова"], False))

    def test_head_sees_taken_deals(self) -> None:
        self.assertTrue(may_see_deal({"takenBy": "Марина"}, ["Руководитель"], True))


if __name__ == "__main__":
    unittest.main()
