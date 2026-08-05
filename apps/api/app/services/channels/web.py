"""Web channel — inbox row is the delivery; mark success."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class WebSendResult:
    external_id: str | None = None


class WebChannel:
    def send(self, text: str, *, notification_id: str) -> WebSendResult:
        # Persistence already happened; nothing else to push.
        return WebSendResult(external_id=notification_id)
