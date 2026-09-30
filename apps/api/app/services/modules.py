from pathlib import Path

import yaml

from app.config import ROOT_DIR, settings
from app.schemas import ModuleOut
from app.tenant_gates import CONTENT_PILOT_ORGS


def load_modules() -> list[ModuleOut]:
    path = Path(settings.tenant_modules_path)
    if not path.is_absolute():
        path = ROOT_DIR / path
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    out: list[ModuleOut] = []
    for item in data.get("modules") or []:
        out.append(
            ModuleOut(
                id=item["id"],
                name=item["name"],
                sku=item.get("sku", "internal"),
                base_url=item["base_url"],
                menu_path=item.get("menu_path", "/"),
                description=item.get("description", ""),
            )
        )
    return out


def modules_for_user(
    allowed: list[str] | None,
    *,
    org_id: str | None = None,
) -> list[ModuleOut]:
    """Return modules granted to the user. Empty/None grant means no modules.

    Non-wcb orgs never see sku=internal_only entries, with one pilot exception:
    `content` remains visible for CONTENT_PILOT_ORGS when already in the grant
    (matches JWT/sidebar tenant_gates). knowledge/chat/analytics/mailings stay hidden.
    """
    if not allowed:
        return []
    allowed_set = set(allowed)
    mods = [m for m in load_modules() if m.id in allowed_set]
    slug = (org_id or "").strip()
    if slug == "wcb":
        return mods
    pilot = slug in CONTENT_PILOT_ORGS
    kept: list[ModuleOut] = []
    for m in mods:
        if m.sku != "internal_only":
            kept.append(m)
            continue
        if pilot and m.id == "content":
            kept.append(m)
    return kept
