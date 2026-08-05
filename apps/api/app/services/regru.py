"""Reg.ru API v2 adapter — WCB profile only."""
from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from typing import Any
from urllib import error, parse, request

from app.config import settings

DEFAULT_REGRU_PATH = Path.home() / ".secrets" / "regru" / "credentials.local.json"
API_BASE = "https://api.reg.ru/api/regru2"
EXPIRING_SOON_DAYS = 30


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


def _parse_expiration(raw: str) -> date | None:
    text = (raw or "").strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text[:19] if " " in text else text[:10], fmt).date()
        except ValueError:
            continue
    return None


def _days_left(expiration: str) -> int | None:
    exp = _parse_expiration(expiration)
    if not exp:
        return None
    return (exp - date.today()).days


def _safe_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _fetch_balance(creds: dict[str, Any]) -> dict[str, Any]:
    answer = check_result(api_call("user/get_balance", {"currency": "RUR"}, creds=creds))
    return {
        "balance": _safe_float(answer.get("prepay")),
        "currency": str(answer.get("currency") or "RUR"),
        "credit": _safe_float(answer.get("credit")),
        "blocked": _safe_float(answer.get("blocked")),
        "login": str(creds.get("username") or ""),
    }


def _fetch_unpaid_bills(creds: dict[str, Any]) -> dict[str, Any]:
    answer = check_result(api_call("bill/get_not_payed", creds=creds))
    bills = answer.get("bills") or answer.get("bill") or []
    if isinstance(bills, dict):
        bills = list(bills.values()) if bills else []
    if not isinstance(bills, list):
        bills = []
    total = 0.0
    count = 0
    for bill in bills:
        if not isinstance(bill, dict):
            continue
        count += 1
        amount = _safe_float(
            bill.get("payment")
            or bill.get("orig_payment")
            or bill.get("pay_amount")
            or bill.get("amount")
            or bill.get("total")
        )
        if amount is not None:
            total += amount
    return {"unpaid_count": count, "unpaid_total": round(total, 2) if count else 0.0}


def fetch_domains(profile: str | None = None) -> dict[str, Any]:
    creds = load_credentials(profile)
    partial_errors: list[str] = []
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
        expiration = str(svc.get("expiration_date") or "")
        days = _days_left(expiration)
        items.append(
            {
                "domain": str(svc.get("dname") or ""),
                "servtype": str(svc.get("servtype") or "domain"),
                "state": str(svc.get("state") or ""),
                "expiration_date": expiration,
                "days_left": days,
                "expiring_soon": days is not None and 0 <= days <= EXPIRING_SOON_DAYS,
                "service_id": svc.get("service_id"),
                "raw": svc,
            }
        )

    account: dict[str, Any] = {"login": str(creds.get("username") or "")}
    try:
        account = _fetch_balance(creds)
    except Exception as exc:  # noqa: BLE001 — partial snapshot
        partial_errors.append(f"balance: {exc}")

    bills: dict[str, Any] = {"unpaid_count": 0, "unpaid_total": 0.0}
    try:
        bills = _fetch_unpaid_bills(creds)
    except Exception as exc:  # noqa: BLE001 — partial snapshot
        partial_errors.append(f"bills: {exc}")

    return {
        "provider": "regru",
        "profile": creds.get("_profile"),
        "account": account,
        "bills": bills,
        "kind": "domains",
        "items": items,
        "count": len(items),
        "partial_errors": partial_errors,
    }
