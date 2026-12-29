import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.desk.config import get_settings
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Channel, ChannelKind, Organization
from app.desk.schemas import ChannelIn, ChannelOut
from app.desk.services import baobab
from app.desk.services.baobab import BaobabError
from app.desk.services.baobab_sync import delivery_status, sync_org

router = APIRouter(prefix="/desk/channels", tags=["channels"])


class BaobabIn(BaseModel):
    url: str = ""
    api_key: str = ""


@router.get("/baobab/delivery")
async def baobab_delivery(auth: AuthContext = Depends(get_current_auth)) -> dict:
    return delivery_status(auth.org)


@router.get("/baobab")
async def baobab_status(auth: AuthContext = Depends(get_current_auth)) -> dict:
    url, key = baobab.credentials(auth.org)
    if not key:
        return {"configured": False, "url": url, "channels": [], "error": ""}
    try:
        remote = await baobab.list_channels(url, key)
    except BaobabError as exc:
        return {"configured": True, "url": url, "channels": [], "error": f"Baobab ответил {exc.status}"}
    return {
        "configured": True,
        "url": url,
        "error": "",
        "channels": [
            {
                "id": str(item.get("id") or ""),
                "transport": str(item.get("transport") or ""),
                "label": str(item.get("label") or ""),
                "status": str(item.get("status") or ""),
            }
            for item in remote
        ],
    }


@router.put("/baobab")
async def save_baobab(
    body: BaobabIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    settings = dict(org.settings or {})
    current = dict(settings.get("baobab") or {})
    if body.url.strip():
        current["url"] = body.url.strip().rstrip("/")
    secret = body.api_key.strip()
    if secret and secret != "***":
        current["api_key"] = secret
    settings["baobab"] = current
    org.settings = settings
    flag_modified(org, "settings")
    await db.commit()
    return {"ok": True}


@router.get("/baobab/media")
async def baobab_media(u: str, auth: AuthContext = Depends(get_current_auth)) -> Response:
    url, key = baobab.credentials(auth.org)
    if not key:
        raise HTTPException(404, "Файл не найден")
    try:
        body, media = await baobab.fetch_media(u, key, url)
    except BaobabError as exc:
        raise HTTPException(404, "Файл не найден") from exc
    return Response(content=body, media_type=media, headers={"Cache-Control": "private, max-age=3600"})


@router.post("/baobab/sync")
async def baobab_sync(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    org = await db.get(Organization, auth.org.id)
    if org is None:
        raise HTTPException(404, "Организация не найдена")
    try:
        return await sync_org(db, org, wait=True)
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Baobab недоступен") from exc
    except BaobabError as exc:
        raise HTTPException(502, f"Baobab ответил {exc.status}") from exc


def _sanitize(ch: Channel) -> ChannelOut:
    cfg = dict(ch.config or {})
    # mask secrets in responses
    for key in ("bot_token", "smtp_password", "imap_password"):
        if key in cfg and cfg[key]:
            cfg[key] = "***"
    return ChannelOut(
        id=ch.id,
        kind=ch.kind.value,
        name=ch.name,
        agent_id=ch.agent_id,
        is_active=ch.is_active,
        config=cfg,
        created_at=ch.created_at,
    )


@router.get("", response_model=list[ChannelOut])
async def list_channels(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[ChannelOut]:
    result = await db.execute(select(Channel).where(Channel.org_id == auth.org.id))
    return [_sanitize(c) for c in result.scalars().all()]


@router.post("", response_model=ChannelOut)
async def create_channel(
    body: ChannelIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ChannelOut:
    try:
        kind = ChannelKind(body.kind)
    except ValueError:
        raise HTTPException(400, "Invalid channel kind")
    config = dict(body.config or {})
    if kind == ChannelKind.web and "public_key" not in config:
        config["public_key"] = auth.org.public_key
    ch = Channel(
        org_id=auth.org.id,
        kind=kind,
        name=body.name,
        agent_id=body.agent_id,
        is_active=body.is_active,
        config=config,
    )
    db.add(ch)
    await db.commit()
    await db.refresh(ch)

    settings = get_settings()
    cfg = dict(ch.config)
    if kind == ChannelKind.telegram:
        cfg["webhook_url"] = f"{settings.telegram_webhook_base}/api/v1/desk/webhooks/telegram/{ch.id}"
    elif kind == ChannelKind.whatsapp:
        cfg["webhook_url"] = f"{settings.telegram_webhook_base}/api/v1/desk/webhooks/wazzup/{ch.id}"
    elif kind == ChannelKind.email:
        cfg["webhook_url"] = f"{settings.telegram_webhook_base}/api/v1/desk/webhooks/email/{ch.id}"
    if cfg != dict(ch.config):
        ch.config = cfg
        await db.commit()
        await db.refresh(ch)
    return _sanitize(ch)


@router.patch("/{channel_id}", response_model=ChannelOut)
async def update_channel(
    channel_id: str,
    body: ChannelIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ChannelOut:
    ch = await db.get(Channel, channel_id)
    if not ch or ch.org_id != auth.org.id:
        raise HTTPException(404, "Channel not found")
    ch.name = body.name
    ch.agent_id = body.agent_id
    ch.is_active = body.is_active
    # merge config; keep secrets if masked
    new_cfg = dict(ch.config or {})
    for k, v in (body.config or {}).items():
        if v != "***":
            new_cfg[k] = v
    ch.config = new_cfg
    await db.commit()
    await db.refresh(ch)
    return _sanitize(ch)