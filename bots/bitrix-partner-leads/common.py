# -*- coding: utf-8 -*-
"""Shared helpers for partner-leads claimer."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
CREDS_PATH = ROOT / "credentials.local.json"
DATA_DIR = ROOT / "data"
STORE_PATH = DATA_DIR / "processed.json"


def load_creds() -> dict[str, Any]:
    if not CREDS_PATH.exists():
        raise SystemExit(f"Missing {CREDS_PATH} — copy credentials.example.json")
    data = json.loads(CREDS_PATH.read_text(encoding="utf-8"))
    if not data.get("office_url") or not data.get("office_email"):
        raise SystemExit("office_url / office_email required in credentials.local.json")
    return data


def norm_city(s: str) -> str:
    s = (s or "").strip().lower().replace("ё", "е")
    s = re.sub(r"\s+", " ", s)
    return s


def city_match(text: str, cities: list[str]) -> str | None:
    hay = norm_city(text)
    if not hay:
        return None
    for city in cities:
        needle = norm_city(city)
        if needle and needle in hay:
            return city
    return None


def load_processed() -> set[str]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not STORE_PATH.exists():
        return set()
    try:
        raw = json.loads(STORE_PATH.read_text(encoding="utf-8"))
        return set(raw.get("ids") or [])
    except (OSError, json.JSONDecodeError):
        return set()


def save_processed(ids: set[str]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    # keep last 2000
    trimmed = sorted(ids)[-2000:]
    STORE_PATH.write_text(json.dumps({"ids": trimmed}, ensure_ascii=False, indent=2), encoding="utf-8")
