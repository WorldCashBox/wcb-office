import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.event_reminders import pending_reminders

NOW = 1_700_000_000_000


def _task(**extra):
    row = {
        "id": "t1",
        "title": "Позвонить Марине",
        "who": "Анна",
        "due": NOW - 60_000,
        "done": False,
        "auto": False,
    }
    row.update(extra)
    return row


class EventReminderTest(unittest.TestCase):
    def test_due_manual_event_is_a_reminder(self) -> None:
        rows = pending_reminders({"tasks": [_task()]}, NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["title"], "Позвонить Марине")

    def test_skips_auto_future_done_and_old(self) -> None:
        fields = {
            "tasks": [
                _task(id="auto", auto=True),
                _task(id="later", due=NOW + 60_000),
                _task(id="done", done=True),
                _task(id="old", due=NOW - 13 * 60 * 60 * 1000),
                _task(id="seen", reminded=True),
                _task(id="nobody", who=""),
            ]
        }
        self.assertEqual(pending_reminders(fields, NOW), [])


if __name__ == "__main__":
    unittest.main()
