"""Reg.ru API v2 adapter — WCB profile only."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib import error, parse, request

from app.config import settings

DEFAULT_REGRU_PATH = Path.home() / ".secrets" / "regru" / "credentials.local.json"
API_BASE = "https://api.reg.ru/api/regru2"


def credentials_path() -> Path:
    raw = (settings.regru_credentials_path or "").strip()
    if raw:
        return Path(raw).expanduser()
    return DEFAULT_REGRU_PATH


def _migrate_to_profiles(raw: dict[str, Any]) -> dict[str, Any]:
    if "profiles" in raw:
        return raw
    if "username" in raw:
        return {
            "default_profile": "personal",
            "profiles": {
                "personal": {
                    "label": "Личный",
                    "username": raw.get("username", ""),
                    "password": raw.get("password", ""),
                    "lang": raw.get("lang", "ru"),
                    **({"user_id": raw["user_id"]} if raw.get("user_id") is not None else {}),
                }
            },
        }
    return {"default_profile": "personal", "profiles": {}}


def load_credentials(profile: str | None = None) -> dict[str, Any]:
    path = credentials_path()
    if not path.exists():
        raise FileNotFoundError(f"Reg.ru credentials not found: {path}")
    raw = _migrate_to_profiles(json.loads(path.read_text(encoding="utf-8")))
    name = (profile or settings.regru_profile or "wcb").strip()
    profiles = raw.get("profiles", {})
    if name not in profiles:
        available = ", ".join(sorted(profiles)) or "(пусто)"
        raise RuntimeError(f"Профиль Reg.ru «{name}» не найден. Доступны: {available}")
    creds = dict(profiles[name])
    creds["_profile"] = name
    return creds


def api_call(path: str, params: dict[str, Any] | None = None, creds: dict[str, Any] | None = None) -> dict[str, Any]:
    payload: dict[str, Any] = dict(params or {})
    if creds:
        payload.setdefault("username", creds.get("username", "").strip())
        payload.setdefault("password", creds.get("password", "").strip())
        payload.setdefault("lang", creds.get("lang", "ru"))
    payload.setdefault("output_content_type", "json")
    body = parse.urlencode(payload).encode("utf-8")
    req = request.Request(
        f"{API_BASE}/{path}",
        data=body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
    )
    try:
        with request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Reg.ru HTTP {exc.code}: {raw}") from exc


def check_result(data: dict[str, Any]) -> dict[str, Any]:
    if data.get("result") == "success":
        return data.get("answer", data)
    code = str(data.get("error_code", "UNKNOWN"))
    text = data.get("error_text", "")
    raise RuntimeError(f"{code}: {text or 'Reg.ru API error'}")


def fetch_domains(profile: str | None = None) -> dict[str, Any]:
    creds = load_credentials(profile)
    params = {
        "input_format": "json",
        "input_data": json.dumps({"servtype": "domain"}, ensure_ascii=False),
    }
    answer = check_result(api_call("service/get_list", params, creds=creds))
    services = answer.get("services") or []
    items: list[dict[str, Any]] = []
    for svc in services:
        if not isinstance(svc, dict):
            continue
        items.append(
            {
                "domain": str(svc.get("dname") or ""),
                "servtype": str(svc.get("servtype") or "domain"),
                "state": str(svc.get("state") or ""),
                "expiration_date": str(svc.get("expiration_date") or ""),
                "service_id": svc.get("service_id"),
                "raw": svc,
            }
        )
    return {
        "provider": "regru",
        "profile": creds.get("_profile"),
        "account": creds.get("username", ""),
        "kind": "domains",
        "items": items,
        "count": len(items),
    }
