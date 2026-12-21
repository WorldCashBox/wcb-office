"""Стоп computer-use: зацикливание, без потолка шагов."""

from __future__ import annotations

import re
from collections import Counter

_ANALYSIS_MARKERS = (
    "почему",
    "диагност",
    "разбер",
    "проанализ",
    "что не так",
    "причин",
    "не делают",
    "не заказ",
)


def normalize_open_target(text: str) -> str:
    raw = (text or "").strip().lower()
    match = re.search(r"https?://[^\s\"'<>]+", raw)
    if match:
        return match.group(0).rstrip(".,;:)").split("?")[0].rstrip("/")
    return raw[:80]


def gesture_fingerprint(action: str, text: str | None, keys: str | None, x: object, y: object) -> str:
    act = (action or "").lower()
    if act == "open":
        return f"open:{normalize_open_target(str(text or ''))}"
    if act == "click":
        return f"click:{x},{y}"
    if act == "type":
        typed = str(text or "")
        return f"type:{len(typed)}:{typed[:40]}"
    if act == "hotkey":
        return f"hotkey:{str(keys or '').lower()}"
    return f"{act}:{str(text or keys or '')[:40]}"


def is_loop(signatures: list[str], fingerprints: list[str], *, window: int = 6) -> bool:
    """Один и тот же жест на почти том же экране."""
    if len(fingerprints) < window or len(signatures) < window:
        return False
    recent_fp = fingerprints[-window:]
    recent_sig = signatures[-window:]
    if len(set(recent_sig)) > 2:
        return False
    if len(set(recent_fp)) == 1:
        return True
    if all(item.startswith("open:") for item in recent_fp):
        return True
    top, seen = Counter(recent_fp).most_common(1)[0]
    return bool(top) and seen >= window - 1


def recovery_hint(goal: str) -> str:
    hint = (
        "Экран и жесты повторяются. Не открывай тот же сайт или программу снова. "
        "Сделай другой жест по содержимому экрана."
    )
    text = (goal or "").lower()
    if any(marker in text for marker in _ANALYSIS_MARKERS):
        return hint + " Пройди путь заказа и напиши вывод по цели."
    return hint


def conclusion_ready(goal: str, detail: str, observe: str = "") -> bool:
    text = f"{observe or ''} {detail or ''}".strip()
    goal_text = (goal or "").lower()
    if not any(marker in goal_text for marker in _ANALYSIS_MARKERS):
        return True
    return len(text) >= 120
