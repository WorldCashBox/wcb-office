"""Кто видит взятую сделку и её переписку."""

from __future__ import annotations

from typing import Any


def norm_person(raw: str) -> str:
    return " ".join(str(raw or "").strip().casefold().replace("ё", "е").split())


def person_match(left: str, right: str) -> bool:
    a, b = norm_person(left), norm_person(right)
    if not a or not b:
        return False
    return a == b or a.startswith(b + " ") or b.startswith(a + " ")


def deal_holder(doc: dict[str, Any] | None) -> str:
    if not isinstance(doc, dict):
        return ""
    return str(doc.get("takenBy") or "").strip()


def may_see_deal(doc: dict[str, Any] | None, viewer_names: list[str], sees_all: bool) -> bool:
    """Свободную сделку видят все. Взятую — только тот, кто нажал «Взять», и руководство."""
    if sees_all:
        return True
    holder = deal_holder(doc)
    if not holder:
        return True
    return any(person_match(holder, name) for name in viewer_names)
