from __future__ import annotations

import json
import re
from typing import Any


_ESC_RE = re.compile(r"\\u[0-9a-fA-F]{4}")


def decode_maybe_escaped(value: Any) -> Any:
    """Decode literal \\uXXXX sequences that models sometimes leave in strings."""
    if isinstance(value, dict):
        return {k: decode_maybe_escaped(v) for k, v in value.items()}
    if isinstance(value, list):
        return [decode_maybe_escaped(v) for v in value]
    if not isinstance(value, str):
        return value

    text = value.strip()
    # unwrap accidental JSON string quoting: "\"Розница\"" / "\"\\u0420...\""
    if len(text) >= 2 and text[0] == text[-1] == '"':
        try:
            unwrapped = json.loads(text)
            if isinstance(unwrapped, str):
                text = unwrapped
        except Exception:
            text = text[1:-1]

    # models often double/triple-escape unicode — peel until stable
    for _ in range(5):
        if not _ESC_RE.search(text):
            break
        prev = text
        try:
            text = text.encode("utf-8").decode("unicode_escape")
        except Exception:
            try:
                text = json.loads(f'"{text}"')
            except Exception:
                text = _ESC_RE.sub(
                    lambda m: chr(int(m.group(0)[2:], 16)),
                    text,
                )
        if text == prev:
            break

    # if whole value is a JSON object/array with escaped guts — normalize
    if text[:1] in "{[":
        try:
            parsed = json.loads(text)
            return decode_maybe_escaped(parsed)
        except Exception:
            pass

    return text


def parse_tool_args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return decode_maybe_escaped(raw)
    if not raw:
        return {}
    if isinstance(raw, str):
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            try:
                data = json.loads(decode_maybe_escaped(raw))
            except Exception:
                return {"raw": decode_maybe_escaped(raw)}
        if isinstance(data, dict):
            return decode_maybe_escaped(data)
        return {"value": decode_maybe_escaped(data)}
    return {}


def client_reply_after_tools(tools_used: list[str], model_text: str) -> str:
    text = (model_text or "").strip()
    if text:
        return decode_maybe_escaped(text)
    if "handoff_to_human" in tools_used:
        return (
            "Спасибо! Собрал данные по заявке и передал менеджеру WorldCashbox. "
            "Он свяжется с вами в рабочее время."
        )
    if "schedule_followup" in tools_used:
        return "Хорошо, напомню вам позже. Если появятся вопросы — напишите в этот чат."
    if "transfer_to_agent" in tools_used:
        return "Заявку передал коллеге в его воронку. Здесь продолжаю отвечать я."
    if "set_fields" in tools_used or "update_lead_stage" in tools_used:
        return "Принял. Чтобы подобрать решение точнее — уточните ещё детали, если нужно."
    return "Чем ещё могу помочь?"
