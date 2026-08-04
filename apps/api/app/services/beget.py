"""Beget Cloud API adapter — WCB account only."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib import error, request

from app.config import ROOT_DIR, settings

DEFAULT_BEGET_PATH = (
    ROOT_DIR.parent / ".worldcash" / "integrations" / "beget" / "credentials.local.json"
)
VPS_LIST_URL = "https://api.beget.com/v1/vps/server/list"


def credentials_path() -> Path:
    raw = (settings.beget_credentials_path or "").strip()
    if raw:
        return Path(raw).expanduser()
    return DEFAULT_BEGET_PATH


def load_token() -> str:
    path = credentials_path()
    if not path.exists():
        raise FileNotFoundError(f"Beget credentials not found: {path}")
    data = json.loads(path.read_text(encoding="utf-8"))
    token = (
        data.get("cloud_vps", {}).get("api_token", "")
        or data.get("api_token", "")
        or ""
    ).strip()
    if not token:
        raise RuntimeError("Нет cloud_vps.api_token в Beget credentials — python tools/beget.py auth")
    return token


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


def fetch_inventory() -> dict[str, Any]:
    """Return normalized VPS inventory for Office live block."""
    token = load_token()
    data = _api_get(VPS_LIST_URL, token)
    servers = data.get("vps") or data.get("servers") or data.get("result") or []
    if isinstance(servers, dict):
        servers = servers.get("servers") or servers.get("list") or servers.get("vps") or []
    items: list[dict[str, Any]] = []
    for row in servers if isinstance(servers, list) else []:
        if not isinstance(row, dict):
            continue
        ip = row.get("ip") or row.get("ip_address") or ""
        if not ip and isinstance(row.get("network"), dict):
            ip = row["network"].get("ip") or row["network"].get("ipv4") or ""
        if not ip and isinstance(row.get("ip_address"), list) and row["ip_address"]:
            first = row["ip_address"][0]
            ip = first.get("ip") if isinstance(first, dict) else str(first)
        name = (
            row.get("display_name")
            or row.get("name")
            or row.get("hostname")
            or row.get("slug")
            or "VPS"
        )
        items.append(
            {
                "id": str(row.get("id") or row.get("uuid") or ""),
                "name": str(name),
                "ip": str(ip),
                "status": str(row.get("status") or row.get("state") or ""),
                "configuration": row.get("configuration") or row.get("slug") or "",
                "raw": row,
            }
        )
    return {
        "provider": "beget",
        "kind": "vps",
        "items": items,
        "count": len(items),
    }
