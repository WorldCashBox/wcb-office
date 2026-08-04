"""Wazzup API v3 adapter — WCB profile, channels inventory."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib import error, request

from app.config import settings

DEFAULT_WAZZUP_PATH = Path.home() / ".secrets" / "wazzup" / "credentials.local.json"
API_BASE = "https://api.wazzup24.com/v3"


def credentials_path() -> Path:
    raw = (settings.wazzup_credentials_path or "").strip()
    if raw:
        return Path(raw).expanduser()
    return DEFAULT_WAZZUP_PATH


def load_api_key(profile: str | None = None) -> tuple[str, str]:
    path = credentials_path()
    if not path.exists():
        raise FileNotFoundError(f"Wazzup credentials not found: {path}")
    raw = json.loads(path.read_text(encoding="utf-8"))
    name = (profile or settings.wazzup_profile or "wcb").strip()
    profiles = raw.get("profiles") or {}
    if name not in profiles:
        # legacy flat {api_key: ...}
        key = (raw.get("api_key") or "").strip()
        if key:
            return key, name
        available = ", ".join(sorted(profiles)) or "(пусто)"
        raise RuntimeError(f"Профиль Wazzup «{name}» не найден. Доступны: {available}")
    key = (profiles[name].get("api_key") or "").strip()
    if not key or key.startswith("ВАШ_"):
        raise RuntimeError(f"Пустой api_key в профиле Wazzup «{name}»")
    return key, name


def _api_get(path: str, token: str) -> Any:
    req = request.Request(
        f"{API_BASE}/{path.lstrip('/')}",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
    )
    try:
        with request.urlopen(req, timeout=45) as resp:
            body = resp.read().decode("utf-8").strip()
            return json.loads(body) if body else {}
    except error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Wazzup HTTP {exc.code}: {raw}") from exc


def fetch_channels(profile: str | None = None) -> dict[str, Any]:
    token, profile_name = load_api_key(profile)
    data = _api_get("channels", token)
    channels = data if isinstance(data, list) else []
    items: list[dict[str, Any]] = []
    for row in channels:
        if not isinstance(row, dict):
            continue
        items.append(
            {
                "channelId": str(row.get("channelId") or ""),
                "name": str(
                    row.get("name")
                    or row.get("plainId")
                    or row.get("transport")
                    or row.get("channelId")
                    or "channel"
                ),
                "transport": str(row.get("transport") or ""),
                "plainId": str(row.get("plainId") or ""),
                "state": str(row.get("state") or ""),
                "raw": row,
            }
        )
    active = sum(1 for i in items if i.get("state") == "active")
    return {
        "provider": "wazzup",
        "profile": profile_name,
        "kind": "channels",
        "items": items,
        "count": len(items),
        "active": active,
        "partner_cabinet": "https://app.wazzup24.com",
        "partner_note": (
            "Биллинг и рефералки — в кабинете партнёра Wazzup (не в user API v3). "
            "Ссылка: Партнёрский кабинет / Оплата рефералов."
        ),
    }
