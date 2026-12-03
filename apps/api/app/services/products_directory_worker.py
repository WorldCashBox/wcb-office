"""Update Office lookups from the catalog module's read-only API."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

import httpx
from jose import jwt

from app.config import settings
from app.database import SessionLocal
from app.security import ALGORITHM
from app.services.products_inventory import (
    load_inventory,
    lock_inventory,
    reconcile_inventory,
)

log = logging.getLogger("office.products")

ORG = "wcb"
SITE = "worldcashbox"
DIRECTORY_AUDIENCE = "wcb-sites-catalog-directory"
INTERVAL_SECONDS = 300
MAX_INVENTORY_BYTES = 16 * 1024 * 1024


def authorization_token() -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "iss": settings.issuer,
            "aud": DIRECTORY_AUDIENCE,
            "sub": "office-product-directory",
            "org_id": ORG,
            "site_key": SITE,
            "type": "catalog-directory",
            "iat": now,
            "exp": now + timedelta(minutes=1),
        },
        settings.office_jwt_secret,
        algorithm=ALGORITHM,
    )


async def refresh_inventory(client: httpx.AsyncClient) -> None:
    base = settings.catalog_directory_url.rstrip("/")
    async with SessionLocal.begin() as db:
        await lock_inventory(db, ORG, SITE)
        async with client.stream(
            "GET",
            f"{base}/api/v1/sites/{SITE}/catalog/office-directory",
            headers={"Authorization": f"Bearer {authorization_token()}"},
        ) as response:
            response.raise_for_status()
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > MAX_INVENTORY_BYTES:
                    raise ValueError("Catalog directory export exceeds size limit")
        inventory = load_inventory(bytes(raw), SITE)
        if not inventory:
            raise ValueError("Empty catalog directory export")
        counts = await reconcile_inventory(
            db, ORG, SITE, inventory, apply=True, archive_missing=True
        )
    if counts["new"] or counts["updated"] or counts["archived"]:
        log.info("Catalog directory updated: %s", counts)


async def run_forever() -> None:
    async with httpx.AsyncClient(timeout=20, follow_redirects=False) as client:
        while True:
            try:
                await asyncio.wait_for(refresh_inventory(client), timeout=55)
            except Exception as exc:
                log.warning("Catalog directory refresh failed: %s", type(exc).__name__)
            await asyncio.sleep(INTERVAL_SECONDS)
