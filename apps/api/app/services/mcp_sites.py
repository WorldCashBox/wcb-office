"""Fixed Sites operations. Never forward a caller-provided path, token or tenant."""
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

import httpx
from fastapi import HTTPException
from jose import jwt
from pydantic import BaseModel, ConfigDict, Field

from app.config import settings
from app.security import ALGORITHM


class Site(BaseModel):
    model_config = ConfigDict(extra="forbid")
    site_key: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")


class Page(Site):
    offset: int = Field(default=0, ge=0, le=1000000)


Status = Literal["new", "working", "done", "spam"]


class Change(Site):
    id: UUID
    previous: Status
    status: Status


class Edit(Site):
    product_id: str = Field(pattern=r"^[A-Za-z0-9_:-][A-Za-z0-9._:-]{0,127}$")
    revision_id: UUID
    name: str | None = Field(default=None, min_length=1, max_length=300)
    description: str | None = Field(default=None, min_length=1, max_length=20000)
    price: int | None = Field(default=None, ge=0)


class Publish(Site):
    expected_observed_release_id: UUID | None = None


class Result(BaseModel):
    data: dict


async def request(user, args, route, method="GET", body=None):
    base = settings.catalog_directory_url.rstrip("/")
    if not base or not settings.office_jwt_secret:
        raise HTTPException(503, "Sites unavailable")
    now = datetime.now(UTC)
    token = jwt.encode({
        "iss": settings.issuer, "aud": "sites", "sub": str(user.id),
        "org_id": user.org_id, "modules": ["sites"], "type": "access",
        "role": user.role, "iat": now, "exp": now + timedelta(seconds=30),
    }, settings.office_jwt_secret, algorithm=ALGORITHM)
    try:
        async with httpx.AsyncClient(timeout=12, follow_redirects=False) as client:
            response = await client.request(
                method, f"{base}/api/v1/sites/{args.site_key}/{route}",
                headers={"Authorization": "Bearer " + token}, json=body,
            )
        if not response.is_success:
            raise HTTPException(response.status_code, "Sites rejected request (%s)" % response.status_code)
        return response.json()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Sites unavailable") from None


async def leads(db, user, args):
    return Result(data=await request(user, args, f"leads?offset={args.offset}"))


async def chats(db, user, args):
    return Result(data=await request(user, args, f"conversations?offset={args.offset}"))


async def publish_catalog(db, user, args):
    release = await request(user, args, "catalog/releases", "POST", {
        "expected_observed_release_id": (
            str(args.expected_observed_release_id)
            if args.expected_observed_release_id is not None
            else None
        ),
    })
    return Result(data=release)


async def catalog_status(db, user, args):
    return Result(data=await request(user, args, "catalog/deployment"))


async def change(db, user, args):
    return Result(data=await request(user, args, f"leads/{args.id}", "PATCH",
                                    {"previous": args.previous, "status": args.status}))


async def products(db, user, args):
    rows = await request(user, args, "products")
    items = []
    for row in rows[args.offset:args.offset + 25]:
        revision = row.get("current_revision")
        if revision:
            payload = revision["payload"]
            items.append(dict(revision_id=revision["id"], product_id=payload["id"],
                              name=payload["name"], price=payload.get("price"),
                              visible=row["website_visible"]))
    return Result(data={"items": items, "next_offset": args.offset + 25
                        if len(rows) > args.offset + 25 else None})


async def edit(db, user, args):
    changes = args.model_dump(include={"price", "name", "description"}, exclude_none=True)
    if not changes or any(isinstance(v, str) and not v.strip() for v in changes.values()):
        raise HTTPException(422, "Provide nonempty changes")
    route = f"products/{args.product_id}"
    row = await request(user, args, route)
    revision = row.get("current_revision")
    if not revision or revision["id"] != str(args.revision_id):
        raise HTTPException(409, "Refresh product revision")
    payload = revision["payload"]
    if payload.get("sbisId") and {"name", "price"} & changes.keys():
        raise HTTPException(403, "Managed by SBIS")
    saved = await request(user, args, route + "/revisions", "POST", {
        "base_revision_id": revision["id"], "payload": {**payload, **changes},
    })
    return Result(data={"product_id": args.product_id, "revision_id": saved["id"]})
