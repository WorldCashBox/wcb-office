"""Beget Cloud + classic API adapter — WCB account only."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib import error, parse, request

from app.config import ROOT_DIR, settings

DEFAULT_BEGET_PATH = (
    ROOT_DIR.parent / ".worldcash" / "integrations" / "beget" / "credentials.local.json"
)
VPS_LIST_URL = "https://api.beget.com/v1/vps/server/list"
CLOUD_LIST_URL = "https://api.beget.com/v1/cloud"
CLASSIC_ACCOUNT_URL = "https://api.beget.com/api/user/getAccountInfo"


def credentials_path() -> Path:
    raw = (settings.beget_credentials_path or "").strip()
    if raw:
        return Path(raw).expanduser()
    return DEFAULT_BEGET_PATH


def load_credentials() -> dict[str, Any]:
    path = credentials_path()
    if not path.exists():
        raise FileNotFoundError(f"Beget credentials not found: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def load_token(data: dict[str, Any] | None = None) -> str:
    payload = data if data is not None else load_credentials()
    token = (
        payload.get("cloud_vps", {}).get("api_token", "")
        or payload.get("api_token", "")
        or ""
    ).strip()
    if not token:
        raise RuntimeError("Нет cloud_vps.api_token в Beget credentials — python tools/beget.py auth")
    return token


def _hosting_creds(data: dict[str, Any]) -> tuple[str, str]:
    hosting = data.get("hosting") if isinstance(data.get("hosting"), dict) else {}
    login = str(hosting.get("login") or data.get("login") or "").strip()
    password = str(hosting.get("password") or data.get("password") or "").strip()
    return login, password


def _api_get(url: str, token: str) -> dict[str, Any]:
    req = request.Request(
        url,
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
    )
    try:
        with request.urlopen(req, timeout=45) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body else {}
    except error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Beget HTTP {exc.code}: {raw}") from exc


def _safe_float(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _safe_int(value: Any) -> int | None:
    if value is None or value == "":
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _extract_ip(row: dict[str, Any]) -> str:
    ip = row.get("ip") or row.get("ip_address") or ""
    if not ip and isinstance(row.get("network"), dict):
        ip = row["network"].get("ip") or row["network"].get("ipv4") or ""
    if not ip and isinstance(row.get("ip_address"), list) and row["ip_address"]:
        first = row["ip_address"][0]
        ip = first.get("ip") if isinstance(first, dict) else str(first)
    if not ip and isinstance(row.get("additional_ip_address"), list) and row["additional_ip_address"]:
        first = row["additional_ip_address"][0]
        ip = first.get("ip") if isinstance(first, dict) else str(first)
    return str(ip or "")


def _normalize_vps(row: dict[str, Any]) -> dict[str, Any]:
    cfg = row.get("configuration") if isinstance(row.get("configuration"), dict) else {}
    software = row.get("software") if isinstance(row.get("software"), dict) else {}
    memory = _safe_int(cfg.get("memory"))
    disk_mb = _safe_int(cfg.get("disk_size"))
    disk_used = _safe_int(row.get("disk_used"))
    os_name = str(software.get("display_name") or software.get("name") or "").strip()
    os_ver = str(software.get("version") or "").strip()
    os_label = f"{os_name} {os_ver}".strip() if os_name else ""
    name = (
        row.get("display_name")
        or row.get("name")
        or row.get("hostname")
        or row.get("slug")
        or "VPS"
    )
    return {
        "id": str(row.get("id") or row.get("uuid") or ""),
        "name": str(name),
        "ip": _extract_ip(row),
        "status": str(row.get("status") or row.get("state") or ""),
        "configuration": cfg.get("name") or row.get("slug") or "",
        "cpu": _safe_int(cfg.get("cpu_count")),
        "memory_mb": memory,
        "disk_gb": round(disk_mb / 1024) if disk_mb else None,
        "disk_used_mb": disk_used,
        "price_month": _safe_float(cfg.get("price_month")),
        "region": str(cfg.get("region") or row.get("region") or ""),
        "os": os_label,
        "created": str(row.get("date_create") or ""),
        "raw": row,
    }


def _normalize_cloud_service(row: dict[str, Any]) -> dict[str, Any]:
    cfg = row.get("configuration") if isinstance(row.get("configuration"), dict) else {}
    name = (
        row.get("display_name")
        or row.get("name")
        or row.get("description")
        or row.get("id")
        or "cloud"
    )
    config_label = (
        cfg.get("name")
        or cfg.get("display_name")
        or row.get("configuration_id")
        or ""
    )
    price = _safe_float(row.get("price_month"))
    if price is None:
        price = _safe_float(cfg.get("price_month"))
    return {
        "id": str(row.get("id") or ""),
        "name": str(name),
        "status": str(row.get("status") or row.get("state") or ""),
        "config": str(config_label),
        "type": str(row.get("type") or row.get("service_type") or cfg.get("group") or "cloud"),
        "price_month": price,
        "raw": row,
    }


def _fetch_account_info(login: str, password: str) -> dict[str, Any]:
    if not login or not password:
        raise RuntimeError("Нет hosting.login/password в Beget credentials")
    body = parse.urlencode(
        {"login": login, "passwd": password, "output_format": "json"}
    ).encode("utf-8")
    req = request.Request(
        CLASSIC_ACCOUNT_URL,
        data=body,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
    )
    try:
        with request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8") or "{}")
    except error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Beget classic HTTP {exc.code}: {raw}") from exc

    if data.get("status") not in ("success", True, 1, "1"):
        err = data.get("error_text") or data.get("error") or data
        raise RuntimeError(f"Beget getAccountInfo: {err}")

    answer = data.get("answer") or {}
    result = answer.get("result") if isinstance(answer, dict) else answer
    if not isinstance(result, dict):
        result = answer if isinstance(answer, dict) else {}

    sites_limit = _safe_int(result.get("plan_site"))
    if sites_limit is not None and sites_limit > 1_000_000:
        sites_limit = None

    return {
        "balance": _safe_float(result.get("user_balance")),
        "plan": str(result.get("plan_name") or ""),
        "rate_month": _safe_float(result.get("user_rate_month")),
        "sites": _safe_int(result.get("user_sites")),
        "sites_limit": sites_limit,
        "quota_mb": _safe_int(result.get("user_quota")),
        "quota_limit_mb": _safe_int(result.get("plan_quota")),
        "server": str(result.get("server_name") or ""),
        "login": login,
    }


def fetch_inventory() -> dict[str, Any]:
    """Return normalized VPS inventory + account + cloud services for Office live block."""
    creds = load_credentials()
    token = load_token(creds)
    partial_errors: list[str] = []

    data = _api_get(VPS_LIST_URL, token)
    servers = data.get("vps") or data.get("servers") or data.get("result") or []
    if isinstance(servers, dict):
        servers = servers.get("servers") or servers.get("list") or servers.get("vps") or []
    items: list[dict[str, Any]] = []
    for row in servers if isinstance(servers, list) else []:
        if isinstance(row, dict):
            items.append(_normalize_vps(row))

    account: dict[str, Any] = {}
    try:
        login, password = _hosting_creds(creds)
        account = _fetch_account_info(login, password)
    except Exception as exc:  # noqa: BLE001 — partial snapshot
        partial_errors.append(f"account: {exc}")

    cloud_services: list[dict[str, Any]] = []
    try:
        cloud_data = _api_get(CLOUD_LIST_URL, token)
        raw_services = cloud_data.get("service") or cloud_data.get("services") or cloud_data.get("result") or []
        if isinstance(raw_services, dict):
            raw_services = list(raw_services.values())
        for row in raw_services if isinstance(raw_services, list) else []:
            if isinstance(row, dict):
                cloud_services.append(_normalize_cloud_service(row))
    except Exception as exc:  # noqa: BLE001 — partial snapshot
        partial_errors.append(f"cloud: {exc}")

    return {
        "provider": "beget",
        "kind": "vps",
        "account": account,
        "items": items,
        "count": len(items),
        "cloud_services": cloud_services,
        "partial_errors": partial_errors,
    }
