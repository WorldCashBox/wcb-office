"""Клиент локального bb (getbb.app): список агентов и постановка треда."""

from __future__ import annotations

from typing import Any

import httpx

from app.desk.config import get_settings


class BbError(RuntimeError):
    pass


def base_url() -> str:
    return get_settings().bb_url.rstrip("/")


async def _request(method: str, path: str, payload: dict | None = None) -> Any:
    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            res = await client.request(method, base_url() + path, json=payload)
    except httpx.HTTPError as exc:
        raise BbError("bb не запущена на этом компьютере") from exc
    if res.status_code >= 400:
        detail = res.text[:400].strip() or res.reason_phrase
        try:
            err = res.json()
        except ValueError:
            err = None
        extra = err.get("details") if isinstance(err, dict) else None
        if isinstance(extra, dict) and extra.get("code") == "missing_executable":
            name = str(extra.get("providerId") or "агент")
            raise BbError(f"Агент {name} не установлен на этом компьютере. Поставьте его и перезапустите bb.")
        raise BbError(f"bb ответила {res.status_code}: {detail}")
    if not res.content:
        return None
    return res.json()


def _rows(data: Any) -> list[dict]:
    if isinstance(data, list):
        return [row for row in data if isinstance(row, dict)]
    if isinstance(data, dict):
        for key in ("providers", "items", "data"):
            value = data.get(key)
            if isinstance(value, list):
                return [row for row in value if isinstance(row, dict)]
    return []


async def providers() -> list[dict[str, Any]]:
    data = await _request("GET", "/api/v1/system/providers")
    out: list[dict[str, Any]] = []
    for row in _rows(data):
        pid = row.get("id") or row.get("providerId")
        if not pid:
            continue
        name = row.get("displayName") or row.get("name") or row.get("label") or pid
        available = row.get("available")
        if available is None:
            available = row.get("signedIn", row.get("installed", True))
        out.append({"id": str(pid), "name": str(name), "available": bool(available)})
    return out


_project_id: str | None = None


async def personal_project_id() -> str:
    global _project_id
    if _project_id:
        return _project_id
    data = await _request("GET", "/api/v1/sidebar-bootstrap")
    personal = (data or {}).get("personalProject") if isinstance(data, dict) else None
    pid = personal.get("id") if isinstance(personal, dict) else None
    if not pid:
        raise BbError("У bb нет личного проекта")
    _project_id = str(pid)
    return _project_id


async def spawn(provider_id: str, title: str, prompt: str) -> dict[str, str]:
    project_id = await personal_project_id()
    data = await _request(
        "POST",
        "/api/v1/threads",
        {
            "projectId": project_id,
            "providerId": provider_id,
            "origin": "app",
            "title": title[:120] or "Сделка",
            "input": [{"type": "text", "text": prompt}],
            "environment": {"type": "project-default"},
        },
    )
    thread_id = str((data or {}).get("id") or "")
    if not thread_id:
        raise BbError("bb не вернула номер треда")
    return {"id": thread_id, "url": base_url() + "/", "providerId": provider_id}
