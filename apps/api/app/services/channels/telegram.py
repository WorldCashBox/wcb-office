"""Telegram channel stub — wire to notify.letscore.tech later."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class TelegramSendResult:
    external_id: str | None = None
    skipped: bool = True
    reason: str = "telegram channel not configured (use notify.letscore.tech later)"


class TelegramChannel:
    def send(self, text: str, *, priority: str = "normal") -> TelegramSendResult:
        return TelegramSendResult()
