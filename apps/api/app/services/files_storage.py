"""Disk helpers for central Office file blobs."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from uuid import uuid4

from app.config import settings

MAX_FILE_BYTES = 15 * 1024 * 1024  # 15 MB
MAX_LINKS_PER_ENTITY = 20

_UNSAFE = re.compile(r'[/\\?%*:|"<>]')


def upload_root() -> Path:
    root = Path(settings.files_upload_dir)
    root.mkdir(parents=True, exist_ok=True)
    return root


def sanitize_filename(name: str) -> str:
    base = _UNSAFE.sub("_", (name or "").strip()) or "file"
    return base[:180]


def make_stored_name(original_name: str) -> str:
    return f"{uuid4()}-{sanitize_filename(original_name)}"


def write_bytes(stored_name: str, data: bytes) -> Path:
    path = upload_root() / stored_name
    path.write_bytes(data)
    return path


def read_bytes(stored_name: str) -> bytes:
    path = upload_root() / stored_name
    return path.read_bytes()


def delete_blob(stored_name: str) -> None:
    path = upload_root() / stored_name
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
