"""Route a notification body to configured channels (pattern from lets-notify)."""

from __future__ import annotations

from dataclasses import dataclass

from app.services.channels.telegram import TelegramChannel
from app.services.channels.web import WebChannel


@dataclass
class DeliveryResult:
    channel: str
    status: str  # success | skipped | failed
    external_id: str | None = None
    error: str | None = None


def render_message(
    *,
    title: str | None,
    body: str,
    priority: str = "normal",
    source: str | None = None,
    tags: list[str] | None = None,
) -> str:
    lines: list[str] = []
    if title:
        lines.append(title)
    lines.append(body)
    footer: list[str] = []
    if source:
        footer.append(f"source: {source}")
    if tags:
        footer.append("tags: " + ", ".join(tags))
    if priority != "normal":
        footer.append(f"priority: {priority}")
    if footer:
        lines.append("")
        lines.append(" · ".join(footer))
    return "\n".join(lines)


class ChannelRouter:
    def dispatch(
        self,
        *,
        channels: list[str],
        text: str,
        notification_id: str,
        priority: str = "normal",
    ) -> list[DeliveryResult]:
        results: list[DeliveryResult] = []
        for ch in channels:
            ch_type = (ch or "web").strip().lower()
            if ch_type == "web":
                sent = WebChannel().send(text, notification_id=notification_id)
                results.append(
                    DeliveryResult(
                        channel="web",
                        status="success",
                        external_id=sent.external_id,
                    )
                )
            elif ch_type == "telegram":
                sent = TelegramChannel().send(text, priority=priority)
                results.append(
                    DeliveryResult(
                        channel="telegram",
                        status="skipped",
                        error=sent.reason,
                    )
                )
            else:
                results.append(
                    DeliveryResult(
                        channel=ch_type,
                        status="failed",
                        error=f"Unsupported channel: {ch_type}",
                    )
                )
        return results
