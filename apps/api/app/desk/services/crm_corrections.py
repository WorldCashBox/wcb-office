"""Правки менеджера к ответам ИИ: агент видит, какой вариант для нас верный."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm.attributes import flag_modified

KEY = "agents_crm_corrections"
LIMIT = 40


def _rows(org) -> list[dict[str, Any]]:
    settings = org.settings if org is not None and isinstance(org.settings, dict) else {}
    stored = settings.get(KEY)
    return [row for row in stored if isinstance(row, dict)] if isinstance(stored, list) else []


def remember_correction(org, *, kind: str, original: str, corrected: str, lead_id: str) -> None:
    kind = str(kind or "").strip()[:32]
    original = str(original or "").strip()[:2000]
    corrected = str(corrected or "").strip()[:2000]
    if not kind or not corrected or original == corrected:
        return
    settings = dict(org.settings) if isinstance(org.settings, dict) else {}
    rows = _rows(org)
    rows.append(
        {
            "kind": kind,
            "original": original,
            "corrected": corrected,
            "leadId": str(lead_id or "")[:36],
            "at": datetime.now(timezone.utc).isoformat(),
        }
    )
    settings[KEY] = rows[-LIMIT:]
    org.settings = settings
    flag_modified(org, "settings")


def corrections_brief(org) -> str:
    rows = _rows(org)
    if not rows:
        return ""
    lines = [
        "Правки менеджеров — это верный вариант для WorldCashbox. "
        "Если ситуация похожа, держи исправленный текст, а не исходное предложение:"
    ]
    labels = {"draft": "ответ клиенту", "summary": "разбор", "next": "следующий шаг"}
    for row in rows[-12:]:
        kind = labels.get(str(row.get("kind") or ""), str(row.get("kind") or "правка"))
        original = str(row.get("original") or "").strip()
        corrected = str(row.get("corrected") or "").strip()
        if not corrected:
            continue
        if original:
            lines.append(f"- {kind}: было «{original[:240]}» → стало «{corrected[:240]}»")
        else:
            lines.append(f"- {kind}: «{corrected[:240]}»")
    return "\n".join(lines) if len(lines) > 1 else ""
