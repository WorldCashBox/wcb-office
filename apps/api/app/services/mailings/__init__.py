"""Email mailings: lists, campaigns, SMTP provider."""

from app.services.mailings.csv_import import parse_recipients_csv
from app.services.mailings.provider import get_email_provider
from app.services.mailings.render import render_body, unsubscribe_footer_html, unsubscribe_footer_text
from app.services.mailings.send import run_campaign_send, send_test_email

__all__ = [
    "get_email_provider",
    "parse_recipients_csv",
    "render_body",
    "run_campaign_send",
    "send_test_email",
    "unsubscribe_footer_html",
    "unsubscribe_footer_text",
]
