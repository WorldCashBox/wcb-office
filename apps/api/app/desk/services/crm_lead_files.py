"""Файлы карточки сделки: менеджер кладёт их в CRM, отдел видит те же файлы в задаче."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified

from app.models import FileLink, StoredFile
from app.services import files_storage as storage

MAX_LEAD_FILES = 20


def files_of(fields: dict[str, Any] | None) -> list[dict[str, Any]]:
    rows = fields.get("files") if isinstance(fields, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[dict[str, Any]] = []
    for item in rows:
        if not isinstance(item, dict):
            continue
        file_id = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        if file_id and name:
            out.append(
                {
                    "id": file_id[:36],
                    "name": name[:180],
                    "size": int(item.get("size") or 0),
                    "mime": str(item.get("mime") or "")[:120],
                }
            )
    return out[:MAX_LEAD_FILES]


def file_links_block(lead_id: str, files: list[dict[str, Any]]) -> str:
    if not files:
        return ""
    lines = ["Файлы сделки:"]
    for item in files:
        lines.append(f"- {item['name']}: /api/v1/desk/crm/leads/{lead_id}/files/{item['id']}")
    return "\n".join(lines)


def remember_file(lead, item: dict[str, Any]) -> list[dict[str, Any]]:
    fields = dict(lead.fields) if isinstance(lead.fields, dict) else {}
    rows = files_of(fields)
    if any(row["id"] == item["id"] for row in rows):
        return rows
    if len(rows) >= MAX_LEAD_FILES:
        raise ValueError("too_many")
    rows.append(item)
    fields["files"] = rows
    lead.fields = fields
    flag_modified(lead, "fields")
    return rows


def forget_file(lead, file_id: str) -> list[dict[str, Any]]:
    fields = dict(lead.fields) if isinstance(lead.fields, dict) else {}
    rows = [row for row in files_of(fields) if row["id"] != file_id]
    fields["files"] = rows
    lead.fields = fields
    flag_modified(lead, "fields")
    return rows


def merge_saved_files(previous: dict[str, Any] | None, body: dict[str, Any]) -> None:
    """Сохранение карточки не должно стереть файл, который только что загрузили."""
    kept = files_of(previous)
    incoming = files_of(body)
    if not kept and not incoming:
        return
    seen = {row["id"] for row in incoming}
    merged = incoming + [row for row in kept if row["id"] not in seen]
    body["files"] = merged[:MAX_LEAD_FILES]


async def copy_links(db, *, files: list[dict[str, Any]], entity_type: str, entity_id: str) -> int:
    try:
        UUID(str(entity_id))
    except ValueError:
        return 0
    copied = 0
    for item in files:
        row = await db.get(StoredFile, item["id"])
        if row is None or row.deleted_at:
            continue
        exists = await db.scalar(
            select(FileLink.id).where(
                FileLink.file_id == row.id,
                FileLink.entity_type == entity_type,
                FileLink.entity_id == str(entity_id),
                FileLink.deleted_at.is_(None),
            )
        )
        if exists:
            copied += 1
            continue
        db.add(FileLink(file_id=row.id, entity_type=entity_type, entity_id=str(entity_id)))
        copied += 1
    return copied


def store_bytes(original_name: str, raw: bytes) -> tuple[str, str, str]:
    original = storage.sanitize_filename(original_name or "file")
    stored_name = storage.make_stored_name(original)
    storage.write_bytes(stored_name, raw)
    return original, stored_name, storage.sha256_hex(raw)
