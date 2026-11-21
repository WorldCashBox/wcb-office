"""Client for the Notify service (private, loopback). Signed requests, best-effort sends.

Office still keeps its own inbox; every notification is also forwarded here so Notify can
deliver it to Telegram and to agents. Until the bell reads from Notify, a Notify outage must
never break Office, so forwarding swallows errors.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import time
from contextlib import asynccontextmanager, nullcontext
from typing import Any
from urllib.parse import quote

import httpx

from app.config import settings

log = logging.getLogger("office.notify")

PRODUCER = "office"
_pending: set[asyncio.Task] = set()
_client: httpx.AsyncClient | None = None


@asynccontextmanager
async def lifespan():
    global _client
    async with httpx.AsyncClient(timeout=5) as client:
        _client = client
        try:
            yield
        finally:
            try:
                await asyncio.gather(*tuple(_pending), return_exceptions=True)
            finally:
                _client = None


def configured() -> bool:
    return bool(settings.notify_url and settings.notify_producer_secret)


def _headers(method: str, path_qs: str, body: bytes) -> dict[str, str]:
    ts = int(time.time())
    msg = f"{ts}.{method}.{path_qs}.".encode() + body
    sig = hmac.new(settings.notify_producer_secret.encode(), msg, hashlib.sha256).hexdigest()
    return {
        "X-Notify-Producer": PRODUCER,
        "X-Notify-Timestamp": str(ts),
        "X-Notify-Signature": sig,
        "Content-Type": "application/json",
    }


async def request(method: str, path: str, payload: dict | None = None) -> Any:
    """Signed call. Raises httpx.HTTPStatusError on non-2xx."""
    body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else b""
    # Standalone callers can also run outside the API lifespan.
    manager = nullcontext(_client) if _client is not None else httpx.AsyncClient(timeout=5)
    async with manager as client:
        resp = await client.request(
            method,
            settings.notify_url.rstrip("/") + path,
            content=body,
            headers=_headers(method, path, body),
        )
    resp.raise_for_status()
    return resp.json() if resp.content else None


def user_path(org_id: str, email: str, tail: str) -> str:
    return f"/v1/users/{quote(org_id, safe='')}/{quote(email.strip().lower(), safe='@')}{tail}"


async def _send_event(payload: dict) -> None:
    try:
        await request("POST", "/v1/events", payload)
    except Exception:  # noqa: BLE001 — forwarding is best-effort
        log.warning("notify forward failed", exc_info=True)


async def send_event(payload: dict) -> dict:
    """Awaited delivery of one event; returns Notify's per-recipient result. Raises on failure."""
    result = await request("POST", "/v1/events", payload)
    return result["results"][0]


def forward_event(
    *,
    org_id: str,
    email: str,
    kind: str,
    body: str,
    title: str | None,
    priority: str,
    entity_url: str | None,
    idempotency_key: str,
    data: dict | None = None,
) -> None:
    """Fire and forget; no-op when Notify is not configured."""
    if not configured():
        return
    task = asyncio.create_task(
        _send_event(
            {
                "org_id": org_id,
                "recipients": [email],
                **({"data": data} if data else {}),
                "kind": kind,
                "title": title,
                "body": body,
                "priority": priority,
                "entity_url": entity_url,
                "idempotency_key": idempotency_key,
            }
        )
    )
    _pending.add(task)
    task.add_done_callback(_pending.discard)
