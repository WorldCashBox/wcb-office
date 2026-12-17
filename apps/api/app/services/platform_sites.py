"""Platform site registry — validation and tenant-scoped persistence helpers."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import PlatformSite

SITE_KEY_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
ALLOWED_ENVIRONMENTS = frozenset({"production", "preview"})
LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


class PlatformSiteError(ValueError):
    """Validation or conflict error with an Office-style detail string."""

    def __init__(self, detail: str, *, status_code: int = 422) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def validate_site_key(site_key: str) -> str:
    key = (site_key or "").strip()
    if not SITE_KEY_RE.fullmatch(key):
        raise PlatformSiteError("Invalid site_key")
    return key


def validate_name(name: str) -> str:
    cleaned = (name or "").strip()
    if not cleaned:
        raise PlatformSiteError("Invalid name")
    return cleaned


def normalize_origin(raw: str, *, environment: str) -> str:
    value = (raw or "").strip()
    if not value:
        raise PlatformSiteError(f"Empty origin for environment '{environment}'")
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https"):
        raise PlatformSiteError(f"Origin must be absolute http(s) URL for '{environment}'")
    if not parts.hostname:
        raise PlatformSiteError(f"Origin host required for '{environment}'")
    if parts.path not in ("", "/") or parts.query or parts.fragment or parts.username or parts.password:
        raise PlatformSiteError(
            f"Origin must be scheme://host[:port] without path/query/fragment for '{environment}'"
        )

    host = parts.hostname.lower()
    try:
        port = parts.port
    except ValueError as exc:
        raise PlatformSiteError(f"Invalid origin port for '{environment}'") from exc

    is_local = host in LOCAL_HOSTS
    if environment == "production":
        if parts.scheme != "https":
            raise PlatformSiteError("production origin must use https")
        if is_local:
            raise PlatformSiteError("production origin cannot be localhost")
    else:
        if parts.scheme == "http" and not is_local:
            raise PlatformSiteError(f"http origins are only allowed for localhost ({environment})")

    netloc = host
    if port is not None:
        default_port = 443 if parts.scheme == "https" else 80
        if port != default_port:
            netloc = f"{host}:{port}"
    # IPv6 literal needs brackets when port is present; urlsplit hostname is bare.
    if ":" in host and not host.startswith("["):
        netloc = f"[{host}]" + (
            f":{port}"
            if port is not None and port != (443 if parts.scheme == "https" else 80)
            else ""
        )

    return urlunsplit((parts.scheme.lower(), netloc, "", "", ""))


def normalize_origins(origins: dict[str, Any] | None) -> dict[str, str]:
    if not isinstance(origins, dict) or not origins:
        raise PlatformSiteError("origins must be a non-empty object")
    unknown = set(origins) - ALLOWED_ENVIRONMENTS
    if unknown:
        raise PlatformSiteError(f"Unsupported origin environments: {', '.join(sorted(unknown))}")
    return {env: normalize_origin(str(origins[env]), environment=env) for env in sorted(origins)}


def require_org_id(user: Any) -> str:
    """Return actor org_id. Empty/missing tenant context is fail-closed (no wcb fallback)."""
    org_id = (getattr(user, "org_id", None) or "").strip()
    if not org_id:
        raise PlatformSiteError("Missing org_id", status_code=403)
    return org_id


async def get_site_for_org(
    db: AsyncSession,
    *,
    org_id: str,
    site_key: str,
    for_update: bool = False,
) -> PlatformSite | None:
    stmt = select(PlatformSite).where(
        PlatformSite.org_id == org_id,
        PlatformSite.site_key == site_key,
    )
    if for_update:
        stmt = stmt.with_for_update()
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def list_sites_for_org(db: AsyncSession, *, org_id: str) -> list[PlatformSite]:
    result = await db.execute(
        select(PlatformSite)
        .where(PlatformSite.org_id == org_id)
        .order_by(PlatformSite.site_key.asc())
    )
    return list(result.scalars().all())


def apply_create(
    *,
    org_id: str,
    site_key: str,
    name: str,
    origins: dict[str, Any],
    active: bool = True,
) -> PlatformSite:
    return PlatformSite(
        org_id=org_id,
        site_key=validate_site_key(site_key),
        name=validate_name(name),
        origins=normalize_origins(origins),
        active=bool(active),
        registry_version=1,
    )


def apply_patch(
    row: PlatformSite,
    *,
    base_registry_version: int,
    name: str | None = None,
    origins: dict[str, Any] | None = None,
    active: bool | None = None,
) -> bool:
    """Apply semantic patch. Returns True if registry_version was bumped."""
    if base_registry_version != row.registry_version:
        raise PlatformSiteError("registry_conflict", status_code=409)

    changed = False
    if name is not None:
        cleaned = validate_name(name)
        if cleaned != row.name:
            row.name = cleaned
            changed = True
    if origins is not None:
        normalized = normalize_origins(origins)
        if normalized != dict(row.origins or {}):
            row.origins = normalized
            changed = True
    if active is not None and bool(active) != bool(row.active):
        row.active = bool(active)
        changed = True

    if changed:
        row.registry_version = int(row.registry_version) + 1
    return changed


WORLDCASHBOX_SEED = {
    "org_id": "wcb",
    "site_key": "worldcashbox",
    "name": "worldcashbox.ru",
    "origins": {
        "production": "https://worldcashbox.ru",
        "preview": "https://worldcashbox.ru",
    },
    "active": True,
    "registry_version": 1,
}

# EVOBOX is a first-class Sites CMS target. Keeping it in the Office registry
# makes it appear in Sites after the normal registry reconcile, without asking
# an operator to recreate the row by hand after every database bootstrap.
EVOBOX_SEED = {
    "org_id": "wcb",
    "site_key": "evobox",
    "name": "evoboxvl.ru",
    "origins": {
        "production": "https://evoboxvl.ru",
        "preview": "https://evoboxvl.ru",
    },
    "active": True,
    "registry_version": 1,
}

CANONICAL_SITE_SEEDS = (WORLDCASHBOX_SEED, EVOBOX_SEED)


async def ensure_site_seed(db: AsyncSession, seed: dict[str, Any]) -> PlatformSite:
    """Insert a canonical site if missing; never overwrite manual edits."""
    existing = await get_site_for_org(
        db,
        org_id=seed["org_id"],
        site_key=seed["site_key"],
    )
    if existing:
        return existing
    row = PlatformSite(
        org_id=seed["org_id"],
        site_key=seed["site_key"],
        name=seed["name"],
        origins=dict(seed["origins"]),
        active=bool(seed["active"]),
        registry_version=int(seed["registry_version"]),
    )
    db.add(row)
    await db.flush()
    return row


async def ensure_worldcashbox_seed(db: AsyncSession) -> PlatformSite:
    return await ensure_site_seed(db, WORLDCASHBOX_SEED)


async def ensure_evobox_seed(db: AsyncSession) -> PlatformSite:
    return await ensure_site_seed(db, EVOBOX_SEED)


async def ensure_canonical_sites(db: AsyncSession) -> list[PlatformSite]:
    return [await ensure_site_seed(db, seed) for seed in CANONICAL_SITE_SEEDS]
