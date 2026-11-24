from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.config import get_settings
from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Channel, ChannelKind
from app.desk.schemas import ChannelIn, ChannelOut

router = APIRouter(prefix="/desk/channels", tags=["channels"])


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