from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import KnowledgeChunk, KnowledgeSource
from app.desk.schemas import KnowledgeIn, KnowledgeOut
from app.desk.services.knowledge import ingest_text

router = APIRouter(prefix="/desk/knowledge", tags=["knowledge"])


@router.get("", response_model=list[KnowledgeOut])
async def list_sources(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> list[KnowledgeOut]:
    sources = (
        await db.execute(
            select(KnowledgeSource)
            .where(KnowledgeSource.org_id == auth.org.id)
            .order_by(KnowledgeSource.created_at.desc())
        )
    ).scalars().all()
    out = []
    for s in sources:
        count = (
            await db.execute(
                select(func.count()).select_from(KnowledgeChunk).where(KnowledgeChunk.source_id == s.id)
            )
        ).scalar() or 0
        out.append(
            KnowledgeOut(
                id=s.id,
                title=s.title,
                kind=s.kind,
                source_ref=s.source_ref,
                chunk_count=count,
                created_at=s.created_at,
            )
        )
    return out


@router.post("", response_model=KnowledgeOut)
async def add_source(
    body: KnowledgeIn,
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> KnowledgeOut:
    if not body.content.strip():
        raise HTTPException(400, "Content required")
    source = await ingest_text(
        db,
        org_id=auth.org.id,
        title=body.title,
        kind=body.kind,
        source_ref=body.source_ref,
        content=body.content,
    )
    count = (
        await db.execute(
            select(func.count()).select_from(KnowledgeChunk).where(KnowledgeChunk.source_id == source.id)
        )
    ).scalar() or 0
    return KnowledgeOut(
        id=source.id,
        title=source.title,
        kind=source.kind,
        source_ref=source.source_ref,
        chunk_count=count,
        created_at=source.created_at,
    )