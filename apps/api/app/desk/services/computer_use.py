"""Claude computer use: скрин → жест мыши. Диалоги сюда не ходят."""

from __future__ import annotations

from typing import Any

import httpx

from app.desk.config import get_settings
from app.desk.services.llm import proxy_url

_CLICKS = {"left_click", "right_click", "middle_click", "double_click", "triple_click"}


def _gesture(block: dict[str, Any]) -> dict[str, Any] | None:
    name = str(block.get("name") or "")
    raw = block.get("input") or {}
    inp = raw if isinstance(raw, dict) else {}
    if name in ("screenshot", "zoom", "cursor_position", "mouse_move"):
        return None
    if name in _CLICKS:
        coord = inp.get("coordinate") or [None, None]
        if not isinstance(coord, (list, tuple)) or len(coord) < 2:
            coord = [None, None]
        action = "double_click" if name == "double_click" else "click"
        return {
            "action": action,
            "x": coord[0],
            "y": coord[1],
            "detail": name,
            "text": None,
            "keys": None,
            "wait_ms": 200,
        }
    if name == "type":
        return {
            "action": "type",
            "text": str(inp.get("text") or ""),
            "detail": "ввод",
            "x": None,
            "y": None,
            "keys": None,
            "wait_ms": 200,
        }
    if name == "key":
        keys = str(inp.get("text") or "").replace("Return", "enter").replace("plus", "+")
        return {
            "action": "hotkey",
            "keys": keys.lower(),
            "detail": f"клавиша {keys}",
            "x": None,
            "y": None,
            "text": None,
            "wait_ms": 200,
        }
    if name == "scroll":
        direction = str(inp.get("scroll_direction") or "down")
        amount = int(inp.get("scroll_amount") or 3)
        return {
            "action": "scroll",
            "text": direction,
            "keys": str(amount),
            "detail": f"scroll {direction} {amount}",
            "x": (inp.get("coordinate") or [None, None])[0] if isinstance(inp.get("coordinate"), list) else None,
            "y": (inp.get("coordinate") or [None, None])[1] if isinstance(inp.get("coordinate"), list) else None,
            "wait_ms": 200,
        }
    if name == "wait":
        ms = int(float(inp.get("duration") or 0.4) * 1000)
        return {"action": "wait", "wait_ms": min(ms, 400), "detail": "пауза", "x": None, "y": None, "text": None, "keys": None}
    return None


async def claude_next_action(
    *,
    goal: str,
    screenshot_jpeg_b64: str,
    screen_width: int,
    screen_height: int,
    recent: list[str],
) -> dict[str, Any]:
    settings = get_settings()
    model = settings.computer_model or "claude-sonnet-5"
    user_text = (
        f"Цель сотрудника:\n{goal}\n\n"
        f"Скриншот {screen_width}x{screen_height} пикселей. Координаты клика — пиксели этого скриншота.\n"
        f"Недавние действия: {recent or '[]'}"
    )
    payload = {
        "model": model,
        "max_tokens": 2000,
        "tools": [
            {
                "type": "computer_toolset_20260801",
                "configs": {"zoom": {"enabled": False}},
            }
        ],
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": user_text},
                    {
                        "type": "image",
                        "source": {
                            "type": "base64",
                            "media_type": "image/jpeg",
                            "data": screenshot_jpeg_b64,
                        },
                    },
                ],
            }
        ],
    }
    headers = {
        "content-type": "application/json",
        "x-api-key": settings.anthropic_api_key,
        "anthropic-version": "2026-10-21",
    }
    client_kwargs: dict[str, Any] = {"timeout": 45.0, "trust_env": False}
    try:
        proxy = proxy_url(settings.llm_http_proxy)
    except ValueError:
        proxy = ""
    if proxy:
        client_kwargs["proxy"] = proxy
    async with httpx.AsyncClient(**client_kwargs) as client:
        resp = await client.post("https://api.anthropic.com/v1/messages", json=payload, headers=headers)
        if resp.status_code >= 400:
            raise RuntimeError(f"Claude {resp.status_code}: {resp.text[:300]}")
        data = resp.json()

    texts: list[str] = []
    gestures: list[dict[str, Any]] = []
    for block in data.get("content") or []:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "text" and block.get("text"):
            texts.append(str(block["text"]))
        elif block.get("type") == "tool_use":
            g = _gesture(block)
            if g:
                gestures.append(g)
            if len(gestures) >= 2:
                break
    observe = " ".join(texts).strip()
    if not gestures:
        done = data.get("stop_reason") == "end_turn" and bool(observe)
        return {
            "observe": observe or "Claude не вернул жест",
            "action": "done" if done else "wait",
            "detail": observe,
            "mark_done": done,
            "model": data.get("model") or model,
        }
    first = gestures[0]
    return {
        "observe": observe or first.get("detail") or "",
        "actions": gestures,
        "action": first["action"],
        "detail": first.get("detail") or observe,
        "x": first.get("x"),
        "y": first.get("y"),
        "text": first.get("text"),
        "keys": first.get("keys"),
        "wait_ms": first.get("wait_ms") or 200,
        "mark_done": False,
        "model": data.get("model") or model,
    }
