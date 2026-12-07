"""Central file storage with polymorphic links to KB entities and task cards."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.dependencies import (
    assert_wcb_org,
    get_current_user,
    require_modules,
    require_org_slug,
    require_roles,
)
from app.models import Counterparty, EngineeringJob, FileLink, Project, Resource, StoredFile, User
from app.schemas import FileLinkCreate, FileOut
from app.services import audit as audit_svc
from app.services import files_storage as storage
from app.tenant_gates import modules_for_org

KB_ENTITY_TYPES = frozenset({"project", "resource", "counterparty"})
TASK_ENTITY_TYPE = "task_card"
# Dual-accept during kanban→tasks cutover; drop after DB UPDATE.
LEGACY_TASK_ENTITY_TYPE = "kanban_card"
TASK_ENTITY_TYPES = frozenset({TASK_ENTITY_TYPE, LEGACY_TASK_ENTITY_TYPE})
ENG_ENTITY_TYPE = "engineering_job"
ALLOWED_ENTITY_TYPES = KB_ENTITY_TYPES | TASK_ENTITY_TYPES | {ENG_ENTITY_TYPE}
WRITE_ROLES = ("admin", "manager")
IMAGE_MIME_PREFIX = "image/"
UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
MODULE_GATE = Depends(require_modules("knowledge", "board"))

router = APIRouter(
    prefix="/files",
    tags=["files"],
)


class KbEntityBrief(BaseModel):
    id: str
    name: str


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


def _disposition(row: StoredFile, *, inline: bool) -> str:
    kind = "inline" if inline else "attachment"
    return f"{kind}; filename*=UTF-8''{quote(row.original_name)}"


def _should_inline(mime: str) -> bool:
    return (mime or "").lower().startswith(IMAGE_MIME_PREFIX)


def _is_task_entity(entity_type: str) -> bool:
    return entity_type in TASK_ENTITY_TYPES


def _is_eng_entity(entity_type: str) -> bool:
    return entity_type == ENG_ENTITY_TYPE


def _normalize_write_entity_type(entity_type: str) -> str:
    """Accept legacy kanban_card; persist as task_card."""
    if entity_type in TASK_ENTITY_TYPES:
        return TASK_ENTITY_TYPE
    return entity_type


def _require_org_for_entity(user: User, entity_type: str) -> str:
    """Return the caller's org slug. Only Tasks/engineering cards are open to non-wcb orgs;
    KB entities (project/resource/counterparty) are global wcb data."""
    slug = require_org_slug(user)
    if not _is_task_entity(entity_type) and not _is_eng_entity(entity_type):
        assert_wcb_org(user)
    return slug


def _require_file_in_org(row: StoredFile, org_slug: str) -> None:
    """The Files API accepts organization files, while private chat uses its own access policy."""
    if row.org_id != org_slug or row.private_chat:
        raise HTTPException(status_code=404, detail="File not found")


def _require_write_for_entity(user: User, entity_type: str) -> None:
    """KB attaches stay admin|manager; task_card / engineering_job allow any board user."""
    if _is_task_entity(entity_type) or _is_eng_entity(entity_type):
        modules = modules_for_org(
            user.modules if isinstance(user.modules, list) else [],
            org_id=user.org_id,
        )
        if user.role in WRITE_ROLES or "board" in modules:
            return
        raise HTTPException(status_code=403, detail="Forbidden")
    if user.role not in WRITE_ROLES:
        raise HTTPException(status_code=403, detail="Forbidden")


async def _require_entity(db: AsyncSession, entity_type: str, entity_id: str, *, org_slug: str | None = None) -> None:
    if entity_type not in ALLOWED_ENTITY_TYPES:
        raise HTTPException(status_code=400, detail="Invalid entity_type")
    if _is_task_entity(entity_type):
        if not UUID_RE.match(entity_id or ""):
            raise HTTPException(status_code=400, detail="Invalid task_card id")
        return
    if _is_eng_entity(entity_type):
        if not UUID_RE.match(entity_id or ""):
            raise HTTPException(status_code=400, detail="Invalid engineering_job id")
        row = await db.get(EngineeringJob, entity_id)
        if row is None or (org_slug and row.org_id != org_slug):
            raise HTTPException(status_code=404, detail="Entity not found")
        return
    model = {"project": Project, "resource": Resource, "counterparty": Counterparty}[entity_type]
    row = await db.get(model, entity_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Entity not found")


async def _ensure_link_capacity(
    db: AsyncSession, *, entity_type: str, entity_id: str
) -> None:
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


def _blob_response(row: StoredFile, *, inline: bool) -> Response:
    try:
        data = storage.read_bytes(row.stored_name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="File blob missing") from None
    return Response(
        content=data,
        media_type=row.mime_type or "application/octet-stream",
        headers={
            "Content-Disposition": _disposition(row, inline=inline),
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/catalog/projects", response_model=list[KbEntityBrief], dependencies=[MODULE_GATE])
async def catalog_projects(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[KbEntityBrief]:
    """Slim KB project list for Kanban «attach from tech card» picker."""
    assert_wcb_org(user)
    result = await db.execute(
        select(Project.id, Project.name)
        .where(Project.deleted_at.is_(None))
        .order_by(Project.name.asc())
    )
    return [KbEntityBrief(id=row.id, name=row.name) for row in result.all()]


@router.get("/catalog/resources", response_model=list[KbEntityBrief], dependencies=[MODULE_GATE])
async def catalog_resources(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[KbEntityBrief]:
    """Slim KB resource list for Kanban picker."""
    assert_wcb_org(user)
    result = await db.execute(
        select(Resource.id, Resource.name)
        .where(Resource.deleted_at.is_(None))
        .order_by(Resource.name.asc())
    )
    return [KbEntityBrief(id=row.id, name=row.name) for row in result.all()]


@router.post("", response_model=FileOut, status_code=201, dependencies=[MODULE_GATE])
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    entity_type: str = Form(...),
    entity_id: str = Form(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    entity_type = _normalize_write_entity_type(entity_type)
    org_slug = _require_org_for_entity(user, entity_type)
    _require_write_for_entity(user, entity_type)
    await _require_entity(db, entity_type, entity_id, org_slug=org_slug)
    await _ensure_link_capacity(db, entity_type=entity_type, entity_id=entity_id)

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
        org_id=org_slug,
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


@router.get("", response_model=list[FileOut], dependencies=[MODULE_GATE])
async def list_files(
    entity_type: str = Query(...),
    entity_id: str = Query(...),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[FileOut]:
    org_slug = _require_org_for_entity(user, entity_type)
    await _require_entity(db, entity_type, entity_id, org_slug=org_slug)
    types = list(TASK_ENTITY_TYPES) if _is_task_entity(entity_type) else [entity_type]
    result = await db.execute(
        select(FileLink)
        .options(selectinload(FileLink.file))
        .where(
            FileLink.entity_type.in_(types),
            FileLink.entity_id == entity_id,
            FileLink.deleted_at.is_(None),
        )
        .order_by(FileLink.created_at.asc())
    )
    links = result.scalars().all()
    out: list[FileOut] = []
    for link in links:
        row = link.file
        if not row or row.deleted_at or row.org_id != org_slug or row.private_chat:
            continue
        out.append(_file_out(link, row))
    return out


@router.post("/{file_id}/links", response_model=FileOut, status_code=201, dependencies=[MODULE_GATE])
async def link_file(
    file_id: str,
    body: FileLinkCreate,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    """Attach an existing blob to another entity without re-uploading."""
    entity_type = _normalize_write_entity_type(body.entity_type)
    org_slug = _require_org_for_entity(user, entity_type)
    _require_write_for_entity(user, entity_type)
    row = await db.get(StoredFile, file_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")
    _require_file_in_org(row, org_slug)

    await _require_entity(db, entity_type, body.entity_id, org_slug=org_slug)

    existing = await db.scalar(
        select(FileLink).where(
            FileLink.file_id == file_id,
            FileLink.entity_type == entity_type,
            FileLink.entity_id == body.entity_id,
        )
    )
    if existing and not existing.deleted_at:
        return _file_out(existing, row)

    await _ensure_link_capacity(db, entity_type=entity_type, entity_id=body.entity_id)
    if not existing:
        link = FileLink(
            file_id=file_id,
            entity_type=entity_type,
            entity_id=body.entity_id,
        )
        db.add(link)
    else:
        existing.deleted_at = None
        link = existing

    await audit_svc.record(
        db,
        action="file.link",
        actor=user,
        entity_type="file",
        entity_id=row.id,
        meta={
            "link_entity_type": entity_type,
            "link_entity_id": body.entity_id,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(row)
    await db.refresh(link)
    return _file_out(link, row)


@router.get("/{file_id}/content", dependencies=[MODULE_GATE])
async def download_file(
    file_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    org_slug = require_org_slug(user)
    row = await db.get(StoredFile, file_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")
    _require_file_in_org(row, org_slug)
    return _blob_response(row, inline=_should_inline(row.mime_type))


@router.delete("/links/{link_id}", status_code=204, response_class=Response, dependencies=[MODULE_GATE])
async def unlink_file(
    link_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    link = await db.get(FileLink, link_id)
    if not link or link.deleted_at:
        raise HTTPException(status_code=404, detail="Link not found")
    org_slug = _require_org_for_entity(user, link.entity_type)
    file_row = await db.get(StoredFile, link.file_id)
    if not file_row or file_row.org_id != org_slug or file_row.private_chat:
        raise HTTPException(status_code=404, detail="Link not found")
    _require_write_for_entity(user, link.entity_type)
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


@router.delete("/{file_id}", status_code=204, response_class=Response, dependencies=[MODULE_GATE])
async def delete_file(
    file_id: str,
    request: Request,
    user: User = Depends(require_roles(*WRITE_ROLES)),
    db: AsyncSession = Depends(get_db),
) -> Response:
    org_slug = require_org_slug(user)
    row = await db.get(StoredFile, file_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="File not found")
    _require_file_in_org(row, org_slug)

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
