"""История Saby не должна бесконечно расти в памяти процесса."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.saby_api import _MAX_STORED_HISTORY, merge_history


def test_merge_history_keeps_newest_slice() -> None:
    fresh = [
        {"saby_id": f"id-{index}", "date": f"2026-01-{(index % 28) + 1:02d}", "number": str(index), "kind": "invoice"}
        for index in range(_MAX_STORED_HISTORY + 25)
    ]
    merged = merge_history(None, fresh, inn="253605220117")
    assert merged["total"] == _MAX_STORED_HISTORY
    assert len(merged["items"]) == _MAX_STORED_HISTORY
    dates = [row["date"] for row in merged["items"]]
    assert dates == sorted(dates, reverse=True)
    assert dates[0] >= dates[-1]
