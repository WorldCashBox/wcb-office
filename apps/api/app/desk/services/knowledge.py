from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.models import KnowledgeChunk, KnowledgeSource
from app.desk.services.llm import LLMProvider, cosine


def chunk_text(text: str, size: int = 800, overlap: int = 100) -> list[str]:
    text = text.strip()
    if not text:
        return []
    chunks: list[str] = []
    i = 0
    while i < len(text):
        chunks.append(text[i : i + size])
        i += max(size - overlap, 1)
    return chunks


async def ingest_text(
    db: AsyncSession,
    *,
    org_id: str,
    title: str,
    kind: str,
    source_ref: str,
    content: str,
) -> KnowledgeSource:
    llm = LLMProvider()
    source = KnowledgeSource(org_id=org_id, title=title, kind=kind, source_ref=source_ref)
    db.add(source)
    await db.flush()

    parts = chunk_text(content)
    embeddings = await llm.embed(parts) if parts else []
    for part, emb in zip(parts, embeddings):
        db.add(
            KnowledgeChunk(
                org_id=org_id,
                source_id=source.id,
                content=part,
                embedding=emb,
            )
        )
    await db.commit()
    await db.refresh(source)
    return source


async def search_knowledge(db: AsyncSession, org_id: str, query: str, limit: int = 5) -> list[str]:
    llm = LLMProvider()
    result = await db.execute(select(KnowledgeChunk).where(KnowledgeChunk.org_id == org_id))
    chunks = list(result.scalars().all())
    if not chunks:
        return []
    q_emb = (await llm.embed([query]))[0]
    scored = []
    for ch in chunks:
        if ch.embedding:
            scored.append((cosine(q_emb, ch.embedding), ch.content))
        else:
            # keyword fallback
            score = sum(1 for w in query.lower().split() if w in ch.content.lower())
            scored.append((float(score), ch.content))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [c for _, c in scored[:limit] if _]