"""Simple in-process sliding-window rate limiter (single worker)."""

from __future__ import annotations

import time
from collections import defaultdict

_hits: dict[str, list[float]] = defaultdict(list)


def allow(key: str, *, limit: int = 10, window_sec: float = 60.0) -> bool:
    now = time.monotonic()
    window = [t for t in _hits[key] if now - t < window_sec]
    if len(window) >= limit:
        _hits[key] = window
        return False
    window.append(now)
    _hits[key] = window
    return True
