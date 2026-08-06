# -*- coding: utf-8 -*-
"""Office API client for partner-leads claimer."""

from __future__ import annotations

from typing import Any

import httpx


class OfficeClient:
    def __init__(self, base_url: str, email: str, password: str) -> None:
        self.base = base_url.rstrip("/")
        self.email = email
        self.password = password
        self._token: str | None = None
        self._client = httpx.Client(timeout=30.0, follow_redirects=True)

    def close(self) -> None:
        self._client.close()

    def login(self) -> None:
        r = self._client.post(
            f"{self.base}/api/v1/auth/login",
            json={"email": self.email, "password": self.password},
        )
        r.raise_for_status()
        data = r.json()
        self._token = data.get("access_token")
        if not self._token:
            raise RuntimeError("Office login: no access_token")

    def _headers(self) -> dict[str, str]:
        if not self._token:
            self.login()
        return {
            "Authorization": f"Bearer {self._token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        url = f"{self.base}{path}"
        r = self._client.request(method, url, headers=self._headers(), **kwargs)
        if r.status_code == 401:
            self.login()
            r = self._client.request(method, url, headers=self._headers(), **kwargs)
        r.raise_for_status()
        if r.status_code == 204 or not r.content:
            return None
        return r.json()

    def get_settings(self) -> dict[str, Any]:
        return self._request("GET", "/api/v1/partner-leads/settings")

    def put_status(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("PUT", "/api/v1/partner-leads/status", json=payload)

    def post_event(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/api/v1/partner-leads/events", json=payload)

    def notify(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request("POST", "/api/v1/partner-leads/notify", json=payload)
