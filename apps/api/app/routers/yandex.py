import asyncio

from fastapi import APIRouter, Depends, HTTPException, Query

from app.dependencies import get_current_user, require_modules
from app.models import User
from app.schemas import YandexOverviewOut, YandexSiteListItem, YandexSiteOut
from app.services import yandex_analytics
from app.dependencies import require_wcb_org_user

router = APIRouter(
    prefix="/yandex",
    tags=["yandex"],
    dependencies=[Depends(require_modules("analytics")), Depends(require_wcb_org_user)],
)


@router.get("/sites", response_model=list[YandexSiteListItem])
async def list_sites(current_user: User = Depends(get_current_user)) -> list[YandexSiteListItem]:
    sites = await asyncio.to_thread(yandex_analytics.list_yandex_sites)
    return [YandexSiteListItem.model_validate(s) for s in sites]


@router.get("/overview", response_model=YandexOverviewOut)
async def get_overview(
    days: int = Query(default=7, ge=1, le=90),
    current_user: User = Depends(get_current_user),
) -> YandexOverviewOut:
    try:
        data = await asyncio.to_thread(yandex_analytics.fetch_overview, days)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return YandexOverviewOut.model_validate(data)


@router.get("/{site_key}", response_model=YandexSiteOut)
async def get_site_analytics(
    site_key: str,
    days: int = Query(default=7, ge=1, le=90),
    current_user: User = Depends(get_current_user),
) -> YandexSiteOut:
    try:
        data = await asyncio.to_thread(yandex_analytics.fetch_site_analytics, site_key, days)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return YandexSiteOut.model_validate(data)
