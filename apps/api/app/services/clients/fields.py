"""Custom field values: validation against client_field_defs."""

from __future__ import annotations

from datetime import date
from typing import Any, Mapping

FIELD_TYPES = frozenset({"text", "number", "date", "bool", "select"})
MAX_TEXT = 2000


class FieldError(ValueError):
    """A custom value does not match its field definition."""


def _check(value: Any, definition: Any) -> Any:
    kind = definition.type
    key = definition.key
    if kind == "text":
        if not isinstance(value, str) or len(value) > MAX_TEXT:
            raise FieldError(f"Поле «{key}»: ожидается текст до {MAX_TEXT} символов")
    elif kind == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise FieldError(f"Поле «{key}»: ожидается число")
    elif kind == "bool":
        if not isinstance(value, bool):
            raise FieldError(f"Поле «{key}»: ожидается да/нет")
    elif kind == "date":
        try:
            if not isinstance(value, str):
                raise ValueError
            date.fromisoformat(value)
        except ValueError:
            raise FieldError(f"Поле «{key}»: ожидается дата ГГГГ-ММ-ДД") from None
    elif kind == "select":
        if value not in list(definition.options or []):
            raise FieldError(f"Поле «{key}»: значение не из списка")
    else:  # pragma: no cover - guarded by definition validation
        raise FieldError(f"Поле «{key}»: неизвестный тип")
    return value


def validate_custom_values(values: Mapping[str, Any], defs: Mapping[str, Any]) -> dict[str, Any]:
    """Validate `values` against active definitions keyed by field key.

    Unknown keys are rejected. None means "clear the value" and is kept so the
    caller can drop the key when merging.
    """
    out: dict[str, Any] = {}
    for key, value in values.items():
        definition = defs.get(key)
        if definition is None:
            raise FieldError(f"Неизвестное поле «{key}»")
        out[key] = None if value is None else _check(value, definition)
    return out
