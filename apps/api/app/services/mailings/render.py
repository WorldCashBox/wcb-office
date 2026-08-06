"""Template rendering for campaign bodies."""

from __future__ import annotations

import html
import re


def render_body(template: str, *, name: str = "", email: str = "") -> str:
    if not template:
        return ""
    out = template
    out = out.replace("{{name}}", name or "")
    out = out.replace("{{Name}}", name or "")
    out = out.replace("{{email}}", email or "")
    out = out.replace("{{Email}}", email or "")
    # strip unknown simple {{var}} to avoid leaking placeholders
    out = re.sub(r"\{\{[a-zA-Z0-9_.]+\}\}", "", out)
    return out


def unsubscribe_footer_html(url: str) -> str:
    safe = html.escape(url, quote=True)
    return (
        '<p style="margin-top:24px;font-size:12px;color:#666">'
        f'<a href="{safe}">Отписаться от рассылки</a>'
        "</p>"
    )


def unsubscribe_footer_text(url: str) -> str:
    return f"\n\n---\nОтписаться: {url}\n"
