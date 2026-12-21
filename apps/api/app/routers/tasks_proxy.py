"""Прокси задач. Nginx сейчас отдаёт /api/tasks в Office API, а не в Next."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.dependencies import require_modules
from app.models import User
from app.routers.workspaces import tasks_workspace_token
from app.security import access_cookie_name, create_access_token, decode_token

router = APIRouter(tags=["tasks-proxy"])

_PASS_REQUEST = ("content-type", "accept")
_PASS_RESPONSE = ("content-type", "cache-control", "etag", "last-modified")
_DEPARTMENTS = frozenset({"all", "development", "engineering", "managers", "marketing"})


def caller_access_token(request: Request) -> tuple[str, dict]:
    bearer = request.headers.get("authorization", "")
    raw = bearer[7:].strip() if bearer.lower().startswith("bearer ") else ""
    if not raw:
        raw = request.cookies.get(access_cookie_name()) or ""
    if not raw:
        raise HTTPException(401, "Not authenticated")
    try:
        claims = decode_token(raw, expected_type="access")
    except ValueError as exc:
        raise HTTPException(401, "Invalid token") from exc
    if not isinstance(claims.get("exp"), int):
        raise HTTPException(401, "Token expiry required")
    return raw, claims


def _upstream_path(path: str) -> str:
    clean = path.strip("/")
    parts = [part for part in clean.split("/") if part]
    if not parts or any(part in {".", ".."} for part in parts):
        raise HTTPException(400, "Некорректный путь")
    return "/".join(parts)


async def _proxy(
    path: str,
    request: Request,
    user: User,
    db: AsyncSession,
) -> Response:
    department = request.headers.get("x-tasks-department")
    if department not in _DEPARTMENTS:
        department = None
    workspace, _role = await tasks_workspace_token(db, user, department)
    _raw, claims = caller_access_token(request)
    access = create_access_token(user, sid=claims.get("sid"), expires_at=claims["exp"])
    target = f"{settings.tasks_api_url.rstrip('/')}/api/{_upstream_path(path)}"
    if request.url.query:
        target = f"{target}?{request.url.query}"
    headers = {
        "authorization": f"Bearer {access}",
        "x-workspace-context": workspace,
    }
    # Tasks принимает сессию офиса и по cookie. Серверный вызов сам её не несёт.
    cookie = request.headers.get("cookie")
    if cookie:
        headers["cookie"] = cookie
    for name in _PASS_REQUEST:
        value = request.headers.get(name)
        if value:
            headers[name] = value
    body = await request.body()
    try:
        async with httpx.AsyncClient(timeout=60.0, follow_redirects=False) as client:
            upstream = await client.request(request.method, target, headers=headers, content=body or None)
    except httpx.HTTPError as exc:
        raise HTTPException(502, "Сервис задач недоступен") from exc
    out = {name: upstream.headers[name] for name in _PASS_RESPONSE if name in upstream.headers}
    return Response(content=upstream.content, status_code=upstream.status_code, headers=out)


@router.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
async def proxy_tasks(
    path: str,
    request: Request,
    user: User = Depends(require_modules("board")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    return await _proxy(path, request, user, db)
