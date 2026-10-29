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
        # Lucide building icon (ISC); see docs/third-party/lucide-LICENSE.
        '<svg class="ic" aria-hidden="true" viewBox="0 0 24 24" fill="none" '
        'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M12 10h.01M12 14h.01M12 6h.01M16 10h.01M16 14h.01M16 6h.01'
        'M8 10h.01M8 14h.01M8 6h.01M9 22v-3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"/>'
        '<rect x="4" y="2" width="16" height="20" rx="2"/></svg>'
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
