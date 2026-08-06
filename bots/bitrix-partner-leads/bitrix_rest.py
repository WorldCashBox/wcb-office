# -*- coding: utf-8 -*-
"""Bitrix24 REST helpers via incoming webhook."""

from __future__ import annotations

import json
from typing import Any
from urllib import error, request


class BitrixRest:
    def __init__(self, webhook_url: str) -> None:
        self.base = webhook_url.rstrip("/") + "/"

    def call(self, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        body = json.dumps(params or {}).encode("utf-8")
        req = request.Request(
            f"{self.base}{method}.json",
            data=body,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        try:
            with request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except error.HTTPError as e:
            detail = e.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Bitrix HTTP {e.code}: {detail}") from e

    def create_deal(
        self,
        *,
        title: str,
        comments: str,
        assignee_id: int,
        category_id: int = 0,
        city: str = "",
    ) -> dict[str, Any]:
        fields: dict[str, Any] = {
            "TITLE": title,
            "COMMENTS": comments,
            "ASSIGNED_BY_ID": assignee_id,
            "CATEGORY_ID": category_id,
            "SOURCE_DESCRIPTION": "Партнёрская заявка Bitrix (auto-claimer)",
        }
        _ = city  # kept in comments
        data = self.call("crm.deal.add", {"fields": fields})
        deal_id = data.get("result")
        if not deal_id:
            raise RuntimeError(f"crm.deal.add failed: {data}")
        return {
            "id": str(deal_id),
            "url": f"https://worldcashbox.bitrix24.ru/crm/deal/details/{deal_id}/",
        }

    def find_recent_deal(self, needle: str, limit: int = 20) -> dict[str, Any] | None:
        needle_l = (needle or "").strip().lower()
        if not needle_l:
            return None
        data = self.call(
            "crm.deal.list",
            {
                "order": {"DATE_CREATE": "DESC"},
                "select": ["ID", "TITLE", "COMMENTS", "ASSIGNED_BY_ID", "DATE_CREATE"],
                "start": 0,
            },
        )
        for row in (data.get("result") or [])[:limit]:
            blob = f"{row.get('TITLE') or ''} {row.get('COMMENTS') or ''}".lower()
            if needle_l in blob:
                did = str(row["ID"])
                return {
                    "id": did,
                    "url": f"https://worldcashbox.bitrix24.ru/crm/deal/details/{did}/",
                    "title": row.get("TITLE") or "",
                }
        return None

    def set_assignee(self, deal_id: str, assignee_id: int) -> None:
        self.call("crm.deal.update", {"id": deal_id, "fields": {"ASSIGNED_BY_ID": assignee_id}})
