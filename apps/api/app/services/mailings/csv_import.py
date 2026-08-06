"""CSV import for mailing recipients."""

from __future__ import annotations

import csv
import io
import re
from typing import Any

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _norm_header(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (value or "").strip().lower())


HEADER_MAP = {
    "email": "email",
    "e-mail": "email",
    "mail": "email",
    "почта": "email",
    "emailaddress": "email",
    "name": "name",
    "fio": "name",
    "фио": "name",
    "имя": "name",
    "fullname": "name",
    "tags": "tags",
    "tag": "tags",
    "теги": "tags",
    "метка": "tags",
}


def parse_recipients_csv(raw: str | bytes) -> dict[str, Any]:
    """Parse CSV with email[, name[, tags]]. Returns added candidates + errors."""
    if isinstance(raw, bytes):
        text = raw.decode("utf-8-sig", errors="replace")
    else:
        text = raw.lstrip("\ufeff")

    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel

    reader = csv.reader(io.StringIO(text), dialect)
    rows = list(reader)
    if not rows:
        return {"recipients": [], "skipped": [], "total_rows": 0}

    header_cells = [_norm_header(c) for c in rows[0]]
    mapped = [HEADER_MAP.get(h, "") for h in header_cells]
    has_header = "email" in mapped

    email_idx = mapped.index("email") if has_header else 0
    name_idx = mapped.index("name") if has_header and "name" in mapped else (1 if not has_header else -1)
    tags_idx = mapped.index("tags") if has_header and "tags" in mapped else -1

    data_rows = rows[1:] if has_header else rows
    recipients: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    seen: set[str] = set()

    for i, row in enumerate(data_rows, start=2 if has_header else 1):
        if not row or all(not str(c).strip() for c in row):
            continue
        email = str(row[email_idx] if email_idx < len(row) else "").strip().lower()
        name = ""
        if name_idx >= 0 and name_idx < len(row):
            name = str(row[name_idx]).strip()
        tags: list[str] = []
        if tags_idx >= 0 and tags_idx < len(row):
            raw_tags = str(row[tags_idx]).strip()
            if raw_tags:
                tags = [t.strip() for t in re.split(r"[;,|]", raw_tags) if t.strip()]

        if not email or not EMAIL_RE.match(email):
            skipped.append({"row": str(i), "email": email, "reason": "invalid_email"})
            continue
        if email in seen:
            skipped.append({"row": str(i), "email": email, "reason": "duplicate_in_file"})
            continue
        seen.add(email)
        recipients.append({"email": email, "name": name, "tags": tags, "source": "csv"})

    return {
        "recipients": recipients,
        "skipped": skipped,
        "total_rows": len(data_rows),
    }
