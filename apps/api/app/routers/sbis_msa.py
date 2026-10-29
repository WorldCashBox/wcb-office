from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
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
    return FileResponse(
        path,
        media_type="text/html",
        headers={
            "Cache-Control": "no-store, private",
            "X-Robots-Tag": "noindex, nofollow",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "frame-ancestors 'self'",
        },
    )
