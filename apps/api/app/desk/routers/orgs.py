from copy import deepcopy

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import MembershipRole
from app.desk.schemas import OrgOut
from app.desk.services.llm import _clean_secret, _is_xai, llm_status_payload

router = APIRouter(prefix="/desk/orgs", tags=["orgs"])


class OrgSettingsIn(BaseModel):
    llm: dict | None = None
    webhooks: dict | None = None


class LlmStatusOut(BaseModel):
    enabled: bool
    mode: str
    source: str
    base_url: str
    model: str
    api_style: str = "chat_completions"
    api_key_set: bool
    api_key_length: int = 0
    saved_key_length: int = 0


def _mask_settings(settings: dict | None) -> dict:
    data = deepcopy(settings or {})
    llm = data.get("llm") or {}
    if llm.get("api_key"):
        llm["api_key"] = "***"
    data["llm"] = llm
    wh = data.get("webhooks") or {}
    if wh.get("secret"):
        wh["secret"] = "***"
    data["webhooks"] = wh
    return data


@router.get("/me", response_model=OrgOut)
async def my_org(auth: AuthContext = Depends(get_current_auth)) -> OrgOut:
    out = OrgOut.model_validate(auth.org)
    out.settings = _mask_settings(getattr(auth.org, "settings", None) or {})
    return out


@router.get("/llm-status", response_model=LlmStatusOut)
async def llm_status(auth: AuthContext = Depends(get_current_auth)) -> LlmStatusOut:
    return LlmStatusOut(**llm_status_payload(auth.org.settings))


@router.patch("/settings")
async def update_settings(
    body: OrgSettingsIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> dict:
    if auth.membership.role not in (MembershipRole.owner, MembershipRole.admin):
        raise HTTPException(403, "Only owner/admin can change settings")
    org = auth.org
    settings = dict(org.settings or {})
    if body.llm is not None:
        llm = dict(settings.get("llm") or {})
        for k, v in body.llm.items():
            if k == "api_key":
                v = _clean_secret(v)
                if v in ("", "***"):
                    continue
                base = str(body.llm.get("base_url") or llm.get("base_url") or "")
                if _is_xai(base) and len(v) < 80:
                    raise HTTPException(400, f"Ключ короткий: {len(v)} символов. Нужен целиком, обычно 84.")
            elif v == "***":
                continue
            llm[k] = v
        settings["llm"] = llm
    if body.webhooks is not None:
        wh = dict(settings.get("webhooks") or {})
        for k, v in body.webhooks.items():
            if v == "***":
                continue
            wh[k] = v
        settings["webhooks"] = wh
    org.settings = settings
    await db.commit()
    await db.refresh(org)
    return {"ok": True, "settings": _mask_settings(org.settings)}