"""Email mailings: lists, campaigns, SMTP provider."""

from app.services.mailings.csv_import import parse_recipients_csv, parse_recipients_file
from app.services.mailings.provider import get_email_provider, resolve_smtp_credentials, sender_status
from app.services.mailings.render import render_body, unsubscribe_footer_html, unsubscribe_footer_text
from app.services.mailings.send import run_campaign_send, send_test_email

__all__ = [
    "get_email_provider",
    "parse_recipients_csv",
    "parse_recipients_file",
    "render_body",
    "resolve_smtp_credentials",
    "run_campaign_send",
    "sender_status",
    "send_test_email",
    "unsubscribe_footer_html",
    "unsubscribe_footer_text",
]
