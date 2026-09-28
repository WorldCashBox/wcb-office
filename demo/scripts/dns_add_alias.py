#!/usr/bin/env python3
"""Add A record office.demo.worldcashbox.ru → 45.11.92.217 via Reg.ru API."""
from __future__ import annotations

import json
import urllib.parse
import urllib.request
from pathlib import Path

CREDS = Path.home() / ".secrets" / "regru" / "credentials.local.json"
DOMAIN = "worldcashbox.ru"
SUBNAME = "office.demo"
IP = "45.11.92.217"


def main() -> None:
    raw = json.loads(CREDS.read_text(encoding="utf-8"))
    profiles = raw.get("profiles") or raw
    profile = profiles.get("wcb") or next(iter(profiles.values()))
    username = profile.get("username") or profile.get("login")
    password = profile.get("password")
    if not username or not password:
        raise SystemExit("regru credentials missing login/password")

    payload = {
        "domains": [{"dname": DOMAIN}],
        "subdomain": SUBNAME,
        "ipaddr": IP,
    }
    data = urllib.parse.urlencode(
        {
            "username": username,
            "password": password,
            "input_format": "json",
            "input_data": json.dumps(payload, ensure_ascii=False),
            "output_content_type": "plain",
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.reg.ru/api/regru2/zone/add_alias",
        data=data,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = resp.read().decode("utf-8", errors="replace")
    print(body)


if __name__ == "__main__":
    main()
