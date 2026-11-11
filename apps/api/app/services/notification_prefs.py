"""Per-user notification settings: which alerts to get, thresholds, browser attention."""

from __future__ import annotations

from copy import deepcopy
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import NotificationPreference

# Each kind: enabled flag plus optional numeric thresholds, (min, max) bounds in LIMITS.
DEFAULTS: dict[str, Any] = {
    "attention": {"sound": True, "flash_title": True, "desktop": False},
    "kinds": {
        "hub_connections": {"enabled": False},
        "hub_service": {"enabled": False},
        # Server monitoring (WCB admins only): problems/recoveries on, daily digest off.
        "infra_alerts": {"enabled": True},
        "infra_digest": {"enabled": False},
        # Beget: only when the balance runs out within N days at the monthly rate.
        "beget_balance": {"enabled": True, "days": 7},
        "beget_quota": {"enabled": True, "percent": 90},
        "beget_vps_disk": {"enabled": True, "percent": 90},
        # Reg.ru: balance is noise by default; domains and errors matter.
        "regru_balance": {"enabled": False, "floor": 500},
        "regru_bills": {"enabled": True},
        "regru_domains": {"enabled": True, "days": 30},
        "regru_errors": {"enabled": True},
        "task_overdue": {"enabled": True},
        "task_events": {"enabled": True},
    },
}

LIMITS: dict[str, tuple[int, int]] = {
    "days": (1, 365),
    "percent": (50, 100),
    "floor": (0, 1_000_000),
}


def merged(stored: dict[str, Any] | None) -> dict[str, Any]:
    """Defaults overlaid with stored values; unknown keys and wrong types are dropped."""
    out = deepcopy(DEFAULTS)
    stored = stored or {}
    for key, flags in (stored.get("attention") or {}).items():
        if key in out["attention"] and isinstance(flags, bool):
            out["attention"][key] = flags
    for kind, cfg in (stored.get("kinds") or {}).items():
        if kind not in out["kinds"] or not isinstance(cfg, dict):
            continue
        for key, value in cfg.items():
            if key not in out["kinds"][kind]:
                continue
            if key == "enabled":
                if isinstance(value, bool):
                    out["kinds"][kind][key] = value
            elif isinstance(value, int) and not isinstance(value, bool):
                lo, hi = LIMITS[key]
                out["kinds"][kind][key] = max(lo, min(hi, value))
    return out


async def get_prefs(db: AsyncSession, user_id: str, org_id: str) -> dict[str, Any]:
    row = await db.get(NotificationPreference, (user_id, org_id))
    return merged(row.prefs if row else None)


async def put_prefs(
    db: AsyncSession, user_id: str, org_id: str, patch: dict[str, Any]
) -> dict[str, Any]:
    row = await db.get(NotificationPreference, (user_id, org_id))
    current = merged(row.prefs if row else None)
    for key, flags in (patch.get("attention") or {}).items():
        if key in current["attention"] and isinstance(flags, bool):
            current["attention"][key] = flags
    for kind, cfg in (patch.get("kinds") or {}).items():
        if kind in current["kinds"] and isinstance(cfg, dict):
            current["kinds"][kind].update(cfg)
    current = merged(current)
    if row is None:
        db.add(NotificationPreference(user_id=user_id, org_id=org_id, prefs=current))
    else:
        row.prefs = current
    await db.flush()
    return current


async def kind_config(
    db: AsyncSession, user_id: str, org_id: str, kind: str
) -> dict[str, Any] | None:
    """Config for one kind, or None when the user switched it off."""
    cfg = (await get_prefs(db, user_id, org_id))["kinds"].get(kind)
    if not cfg or not cfg.get("enabled"):
        return None
    return cfg
