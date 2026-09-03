"""Central file storage with polymorphic links to KB entities."""

from __future__ import annotations

from datetime import UTC, datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import get_current_user, require_modules, require_roles
from app.models import Counterparty, FileLink, Project, Resource, StoredFile, User
from app.schemas import FileOut
from app.services import audit as audit_svc
from app.services import files_storage as storage

ALLOWED_ENTITY_TYPES = frozenset({"project", "resource", "counterparty"})
WRITE_ROLES = ("admin", "manager")

router = APIRouter(
    prefix="/files",
    tags=["files"],
    dependencies=[Depends(require_modules("knowledge"))],
)


def _file_out(link: FileLink, row: StoredFile) -> FileOut:
    return FileOut(
        id=row.id,
        link_id=link.id,
        original_name=row.original_name,
        mime_type=row.mime_type,
        size=row.size,
        sha256=row.sha256 or "",
        entity_type=link.entity_type,
        entity_id=link.entity_id,
        uploaded_by=row.uploaded_by,
        created_at=row.created_at,
    )


async def _require_entity(db: AsyncSession, entity_type: str, entity_id: str) -> None:
    if entity_type not in ALLOWED_ENTITY_TYPES:
        raise HTTPException(status_code=400, detail="Invalid entity_type")
    model = {"project": Project, "resource": Resource, "counterparty": Counterparty}[entity_type]
    row = await db.get(model, entity_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Entity not found")


@router.post("", response_model=FileOut, status_code=201)
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    entity_type: str = Form(...),
    entity_id: str = Form(...),
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    await _require_entity(db, entity_type, entity_id)

    live_count = await db.scalar(
        select(func.count())
        .select_from(FileLink)
        .where(
            FileLink.entity_type == entity_type,
            FileLink.entity_id == entity_id,
            FileLink.deleted_at.is_(None),
        )
    )
    if (live_count or 0) >= storage.MAX_LINKS_PER_ENTITY:
        raise HTTPException(
            status_code=400,
            detail=f"Слишком много файлов (макс. {storage.MAX_LINKS_PER_ENTITY})",
        )

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Пустой файл")
    if len(raw) > storage.MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="Файл слишком большой (макс. 15 МБ)")

    original = storage.sanitize_filename(file.filename or "file")
    stored_name = storage.make_stored_name(original)
    mime = (file.content_type or "").strip() or "application/octet-stream"
    digest = storage.sha256_hex(raw)

    storage.write_bytes(stored_name, raw)

    row = StoredFile(
        original_name=original,
        stored_name=stored_name,
        mime_type=mime[:255],
        size=len(raw),
        sha256=digest,
        uploaded_by=user.id,
    )
    db.add(row)
    await db.flush()

    link = FileLink(file_id=row.id, entity_type=entity_type, entity_id=entity_id)
    db.add(link)
    await audit_svc.record(
        db,
        action="file.upload",
        actor=user,
        entity_type="file",
        entity_id=row.id,
        meta={
            "original_name": original,
            "size": len(raw),
            "link_entity_type": entity_type,
            "link_entity_id": entity_id,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(row)
    await db.refresh(link)
    return _file_out(link, row)


@router.get("", response_model=list[FileOut])
async def list_files(
    entity_type: str = Query(...),
    entity_id: str = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[FileOut]:
    del user  # auth via module gate
    await _require_entity(db, entity_type, entity_id)
    result = await db.execute(
        select(FileLink)
        .options(selectinload(FileLink.file))
        .where(
            FileLink.entity_type == entity_type,
            FileLink.entity_id == entity_id,
            FileLink.deleted_at.is_(None),
        )
        .order_by(FileLink.created_at.asc())
    )
    links = result.scalars().all()
    out: list[FileOut] = []
    for link in links:
        row = link.file
        if not row or row.deleted_at:
            continue
        out.append(_file_out(link, row))
    return out


@router.get("/{file_id}/content")
async def download_file(
    file_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    del user
    row = await db.get(StoredFile, file_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")
    try:
        data = storage.read_bytes(row.stored_name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File blob missing") from None

    disposition = f"attachment; filename*=UTF-8''{quote(row.original_name)}"
    return Response(
        content=data,
        media_type=row.mime_type or "application/octet-stream",
        headers={"Content-Disposition": disposition},
    )


@router.delete("/links/{link_id}", status_code=204, response_class=Response)
async def unlink_file(
    link_id: str,
    request: Request,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> Response:
    link = await db.get(FileLink, link_id)
    if not link or link.deleted_at:
        raise HTTPException(status_code=404, detail="Link not found")
    link.deleted_at = datetime.now(UTC)
    await audit_svc.record(
        db,
        action="file.unlink",
        actor=user,
        entity_type="file_link",
        entity_id=link.id,
        meta={
            "file_id": link.file_id,
            "link_entity_type": link.entity_type,
            "link_entity_id": link.entity_id,
        },
        request=request,
    )
    await db.commit()
    return Response(status_code=204)


@router.delete("/{file_id}", status_code=204, response_class=Response)
async def delete_file(
    file_id: str,
    request: Request,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> Response:
    row = await db.get(StoredFile, file_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")

    now = datetime.now(UTC)
    row.deleted_at = now
    result = await db.execute(
        select(FileLink).where(FileLink.file_id == file_id, FileLink.deleted_at.is_(None))
    )
    for link in result.scalars().all():
        link.deleted_at = now

    stored_name = row.stored_name
    await audit_svc.record(
        db,
        action="file.delete",
        actor=user,
        entity_type="file",
        entity_id=row.id,
        meta={"original_name": row.original_name, "size": row.size},
        request=request,
    )
    await db.commit()
    storage.delete_blob(stored_name)
    return Response(status_code=204)
