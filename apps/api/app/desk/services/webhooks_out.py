from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger("wcb-agents.webhooks")


async def fire_handoff_webhook(org_settings: dict | None, payload: dict[str, Any]) -> dict[str, Any]:
    cfg = ((org_settings or {}).get("webhooks") or {})
    url = (cfg.get("handoff_url") or "").strip()
    if not url:
        return {"sent": False, "reason": "not_configured"}
    headers = {"Content-Type": "application/json"}
    secret = cfg.get("secret")
    if secret:
        headers["X-WCB-Webhook-Secret"] = secret
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(url, json=payload, headers=headers)
        return {"sent": True, "status_code": resp.status_code}
    except Exception as exc:
        logger.exception("handoff webhook failed")
        return {"sent": False, "error": str(exc)}