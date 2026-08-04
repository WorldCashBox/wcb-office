"""Shared Yandex API client for WorldCash sites."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_API_ROOT = Path(__file__).resolve().parents[2]  # apps/api
_OFFICE = _API_ROOT.parent.parent
_DEFAULT_SITES = _OFFICE / "tenants" / "wcb" / "yandex_sites.json"
_YANDEX_DIR_CANDIDATES = [
    Path(os.environ["YANDEX_CONFIG_DIR"]) if os.environ.get("YANDEX_CONFIG_DIR") else None,
    _OFFICE / ".yandex",
    _OFFICE.parent / ".yandex" if (_OFFICE.parent / ".yandex").is_dir() else None,
]
YANDEX_DIR = next((d for d in _YANDEX_DIR_CANDIDATES if d and d.is_dir()), _OFFICE / ".yandex")
CREDENTIALS_PATH = Path(
    os.environ.get("YANDEX_CREDENTIALS_PATH", str(YANDEX_DIR / "credentials.local.json"))
)
SITES_PATH = Path(os.environ.get("YANDEX_SITES_PATH", str(_DEFAULT_SITES)))


@dataclass
class SiteProfile:
    key: str
    label: str
    domain: str
    webmaster_host: str
    metrika_counter_id: int | None
    project_path: str | None = None


@dataclass
class YandexClient:
    token: str

    def request(self, url: str) -> dict | list:
        req = urllib.request.Request(
            url,
            headers={
                "Authorization": f"OAuth {self.token}",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"HTTP {exc.code} {url}\n{body}") from exc


def load_credentials() -> dict[str, Any]:
    if not CREDENTIALS_PATH.exists():
        raise SystemExit(
            f"Missing {CREDENTIALS_PATH}\n"
            "Create credentials.local.json with oauth_token (see .yandex/README.md)."
        )
    return json.loads(CREDENTIALS_PATH.read_text(encoding="utf-8"))


def load_sites() -> dict[str, SiteProfile]:
    if not SITES_PATH.exists():
        raise SystemExit(f"Missing {SITES_PATH}")
    raw = json.loads(SITES_PATH.read_text(encoding="utf-8"))
    sites: dict[str, SiteProfile] = {}
    for key, value in raw.items():
        counter = value.get("metrika_counter_id")
        sites[key] = SiteProfile(
            key=key,
            label=value.get("label", key),
            domain=value["domain"],
            webmaster_host=value["webmaster_host"],
            metrika_counter_id=int(counter) if counter else None,
            project_path=value.get("project_path"),
        )
    return sites


def get_client() -> YandexClient:
    token = os.environ.get("YANDEX_OAUTH_TOKEN", "").strip()
    if not token:
        token = str(load_credentials().get("oauth_token", "")).strip()
    if not token:
        raise SystemExit("OAuth token not found in .yandex/credentials.local.json")
    return YandexClient(token=token)


def get_site(key: str) -> SiteProfile:
    sites = load_sites()
    if key not in sites:
        known = ", ".join(sorted(sites))
        raise SystemExit(f"Unknown site '{key}'. Known: {known}")
    return sites[key]


def webmaster_user(client: YandexClient) -> dict:
    return client.request("https://api.webmaster.yandex.net/v4/user")


def webmaster_hosts(client: YandexClient, user_id: int) -> dict:
    return client.request(f"https://api.webmaster.yandex.net/v4/user/{user_id}/hosts")


def webmaster_summary(client: YandexClient, user_id: int, host_id: str) -> dict:
    enc = urllib.parse.quote(host_id, safe="")
    return client.request(
        f"https://api.webmaster.yandex.net/v4/user/{user_id}/hosts/{enc}/summary"
    )


def webmaster_diagnostics(client: YandexClient, user_id: int, host_id: str) -> dict:
    enc = urllib.parse.quote(host_id, safe="")
    return client.request(
        f"https://api.webmaster.yandex.net/v4/user/{user_id}/hosts/{enc}/diagnostics"
    )


def webmaster_sitemaps(client: YandexClient, user_id: int, host_id: str) -> dict:
    enc = urllib.parse.quote(host_id, safe="")
    return client.request(
        f"https://api.webmaster.yandex.net/v4/user/{user_id}/hosts/{enc}/user-added-sitemaps"
    )


def metrika_counters(client: YandexClient) -> dict:
    return client.request("https://api-metrika.yandex.net/management/v1/counters")


def metrika_stats(client: YandexClient, counter_id: int, days: int = 7) -> dict:
    date1 = "yesterday" if days <= 1 else f"{days}daysAgo"
    params = urllib.parse.urlencode(
        {
            "ids": counter_id,
            "metrics": "ym:s:visits,ym:s:users,ym:s:pageviews,ym:s:bounceRate",
            "dimensions": "ym:s:date",
            "date1": date1,
            "date2": "today",
            "sort": "-ym:s:date",
        }
    )
    return client.request(f"https://api-metrika.yandex.net/stat/v1/data?{params}")


def pick_host(hosts: dict, preferred: str) -> dict | None:
    pref = preferred.rstrip("/").lower()
    domain = pref.replace("https://", "").replace("http://", "").split("/")[0]
    for host in hosts.get("hosts", []):
        for key in ("unicode_host_url", "ascii_host_url"):
            url = str(host.get(key, "")).rstrip("/").lower()
            if url == pref or url == pref.replace("https://", "http://"):
                return host
    for host in hosts.get("hosts", []):
        url = str(host.get("unicode_host_url", host.get("ascii_host_url", ""))).lower()
        if domain in url:
            return host
    return None


def pick_counter(client: YandexClient, site: SiteProfile) -> tuple[int, str]:
    counters = metrika_counters(client).get("counters", [])
    if site.metrika_counter_id:
        for counter in counters:
            if counter.get("id") == site.metrika_counter_id:
                return site.metrika_counter_id, str(counter.get("name", "?"))
    domain = site.domain.lower()
    for counter in counters:
        counter_site = str(counter.get("site", "")).lower()
        if domain in counter_site:
            return int(counter["id"]), str(counter.get("name", "?"))
    if counters:
        counter = counters[0]
        return int(counter["id"]), str(counter.get("name", "?"))
    raise SystemExit(f"No Metrika counter found for {site.key}")


def resolve_webmaster_host(client: YandexClient, site: SiteProfile) -> tuple[int, dict]:
    user = webmaster_user(client)
    user_id = int(user["user_id"])
    hosts = webmaster_hosts(client, user_id)
    host = pick_host(hosts, site.webmaster_host)
    if not host:
        raise SystemExit(f"Host not found in Webmaster: {site.webmaster_host}")
    return user_id, host


def active_problems(diagnostics: dict) -> list[tuple[str, str, str | None]]:
    data = diagnostics.get("problems", diagnostics)
    items: list[tuple[str, str, str | None]] = []
    for code, info in data.items():
        if not isinstance(info, dict):
            continue
        if info.get("state") == "PRESENT":
            items.append(
                (
                    code,
                    str(info.get("severity", "?")),
                    info.get("last_state_update"),
                )
            )
    items.sort(key=lambda x: (x[1], x[0]))
    return items
