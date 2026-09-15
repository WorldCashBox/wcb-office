from pathlib import Path

import yaml

from app.config import ROOT_DIR, settings
from app.schemas import ModuleOut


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


def modules_for_user(allowed: list[str] | None) -> list[ModuleOut]:
    """Return modules granted to the user. Empty/None grant means no modules."""
    if not allowed:
        return []
    allowed_set = set(allowed)
    return [m for m in load_modules() if m.id in allowed_set]
