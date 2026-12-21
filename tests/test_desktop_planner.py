import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.desktop_planner import (
    _done_is_real,
    goal_needs_conclusion,
    loop_hint,
    recent_history,
)


def _step(index: int, kind: str, title: str, detail: str) -> SimpleNamespace:
    return SimpleNamespace(step_index=index, kind=kind, title=title, detail=detail)


class DesktopPlannerTests(unittest.TestCase):
    def test_history_keeps_recent_steps_not_only_the_last(self) -> None:
        steps = [_step(i, "action", f"burst:open", f"открыть → browser https://worldcashbox.ru/{i}") for i in range(5)]
        history = recent_history(steps, limit=3)
        self.assertEqual(len(history), 3)
        self.assertIn("worldcashbox.ru/2", history[0])
        self.assertIn("worldcashbox.ru/4", history[-1])

    def test_loop_hint_when_same_site_reopened(self) -> None:
        steps = [
            _step(i, "action", "burst:open", "открыть сайт → browser https://worldcashbox.ru")
            for i in range(4)
        ]
        hint = loop_hint(steps)
        self.assertIn("worldcashbox.ru", hint)
        self.assertIn("Не открывай", hint)

    def test_analysis_done_requires_conclusion(self) -> None:
        goal = "Диагностика сайта\nпочему заходят на сайт но не делают заказы"
        self.assertTrue(goal_needs_conclusion(goal))
        thin = {"mark_done": True, "observe": "Сайт открыт", "action": "done"}
        first = {"action": "done", "detail": "Сайт открыт"}
        self.assertFalse(_done_is_real(thin, first, goal))
        full = {
            "mark_done": True,
            "observe": (
                "На главной нет кнопки заказа, каталог открывается только из меню, "
                "в корзине нет расчёта доставки и форма не показывает ошибку."
            ),
            "action": "done",
        }
        first_full = {
            "action": "done",
            "detail": (
                "Заказы не оформляют, потому что путь до корзины спрятан в меню, "
                "а на карточке товара нет явной кнопки купить."
            ),
        }
        self.assertTrue(_done_is_real(full, first_full, goal))

    def test_plain_done_still_rejects_unfinished_text(self) -> None:
        data = {"mark_done": True, "observe": "Документ пустой, нужно ввести текст", "action": "done"}
        first = {"action": "done", "detail": "нужно ввести"}
        self.assertFalse(_done_is_real(data, first, "написать письмо"))
