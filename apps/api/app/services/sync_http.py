"""Reuse the certificate store across polls, keeping cookies and connections private."""

from functools import cache
from ssl import SSLContext

import httpx


@cache
def sync_tls_context() -> SSLContext:
    return httpx.create_ssl_context()
