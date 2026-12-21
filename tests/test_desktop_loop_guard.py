import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "desktop_agent"))

from loop_guard import conclusion_ready, gesture_fingerprint, is_loop, normalize_open_target, recovery_hint


class DesktopLoopGuardTests(unittest.TestCase):
    def test_same_open_is_one_target(self) -> None:
        self.assertEqual(
            normalize_open_target("https://worldcashbox.ru/?utm=1"),
            "https://worldcashbox.ru",
        )
        first = gesture_fingerprint("open", "https://worldcashbox.ru/", None, None, None)
        second = gesture_fingerprint("open", "https://worldcashbox.ru", None, None, None)
        self.assertEqual(first, second)

    def test_repeated_open_on_same_screen_is_loop(self) -> None:
        fps = ["open:https://worldcashbox.ru"] * 6
        sigs = ["aaa111"] * 6
        self.assertTrue(is_loop(sigs, fps))
        self.assertFalse(is_loop(sigs[:3], fps[:3]))

    def test_changing_screen_is_not_loop(self) -> None:
        fps = [f"click:{i},10" for i in range(6)]
        sigs = [f"sig{i}" for i in range(6)]
        self.assertFalse(is_loop(sigs, fps))

    def test_analysis_needs_written_conclusion(self) -> None:
        goal = "почему заходят на сайт но не делают заказы"
        self.assertFalse(conclusion_ready(goal, "сайт открыт"))
        self.assertTrue(
            conclusion_ready(
                goal,
                "Кнопка заказа не видна на первом экране, корзина открывается только из карточки товара, "
                "форма не показывает ошибку доставки.",
            )
        )
        self.assertIn("путь заказа", recovery_hint(goal))
        self.assertTrue(conclusion_ready("открыть блокнот", ""))
