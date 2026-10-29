from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.dependencies import get_current_user
from app.database import get_db
from app.models import User
from app.services.sbis_msa import can_access

router = APIRouter(prefix="/sbis-msa", tags=["sbis-msa"])


@router.get("/report")
async def report(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    # Read live membership/grants, including for legacy tokens without sid.
    if not await can_access(db, user):
        raise HTTPException(status_code=403, detail="Access denied")
    path = Path(settings.sbis_msa_report_path)
    if not settings.sbis_msa_report_path or not path.is_file():
        raise HTTPException(status_code=503, detail="Report unavailable")
    # Add Office navigation at delivery time so scheduled report rebuilds keep it.
    html = path.read_text(encoding="utf-8")
    marker = '<nav id="nav"></nav>'
    if html.count(marker) != 1:
        raise HTTPException(status_code=503, detail="Report navigation unavailable")
    back = (
        '<a class="nav" href="/" target="_top" '
        'style="text-decoration:none" aria-label="В офис">'
        '<svg class="ic" aria-hidden="true"><use href="#i-undo"/></svg>'
        'В офис</a>'
    )
    html = html.replace(marker, marker + back)
    html = html.replace("<title>Аналитика воронки продаж</title>", "<title>Аналитика СБИС</title>")
    return HTMLResponse(
        html,
        headers={
            "Cache-Control": "no-store, private",
            "X-Robots-Tag": "noindex, nofollow",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "frame-ancestors 'self'",
        },
    )
