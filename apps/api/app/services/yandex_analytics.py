"""Yandex Metrika + Webmaster analytics for Office."""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

_INTEGRATIONS_DIR = Path(__file__).resolve().parent.parent / "integrations"

if str(_INTEGRATIONS_DIR) not in sys.path:
    sys.path.insert(0, str(_INTEGRATIONS_DIR))

from yandex_lib import (  # noqa: E402
    active_problems,
    get_client,
    get_site,
    load_sites,
    metrika_counters,
    metrika_stats,
    resolve_webmaster_host,
    webmaster_diagnostics,
    webmaster_summary,
)


def _safe_metrika(client: Any, site: Any, days: int) -> dict[str, Any] | None:
    counters = metrika_counters(client).get("counters", [])
    counter_id: int | None = site.metrika_counter_id
    counter_name = "?"

    if counter_id:
        for counter in counters:
            if counter.get("id") == counter_id:
                counter_name = str(counter.get("name", "?"))
                break
    else:
        domain = site.domain.lower()
        for counter in counters:
            counter_site = str(counter.get("site", "")).lower()
            if domain in counter_site:
                counter_id = int(counter["id"])
                counter_name = str(counter.get("name", "?"))
                break

    if not counter_id:
        return None

    stats = metrika_stats(client, counter_id, days=days)
    rows = stats.get("data", [])
    daily: list[dict[str, Any]] = []
    total_visits = 0
    total_users = 0
    total_pageviews = 0
    bounce_sum = 0.0
    bounce_count = 0

    for row in rows:
        metrics = row.get("metrics", [])
        visits = int(metrics[0]) if len(metrics) > 0 else 0
        users = int(metrics[1]) if len(metrics) > 1 else 0
        pageviews = int(metrics[2]) if len(metrics) > 2 else 0
        bounce = float(metrics[3]) if len(metrics) > 3 else None
        date = row.get("dimensions", [{}])[0].get("name", "?")

        total_visits += visits
        total_users += users
        total_pageviews += pageviews
        if bounce is not None:
            bounce_sum += bounce
            bounce_count += 1

        daily.append(
            {
                "date": date,
                "visits": visits,
                "users": users,
                "pageviews": pageviews,
                "bounce_rate": bounce,
            }
        )

    return {
        "counter_id": counter_id,
        "counter_name": counter_name,
        "visits": total_visits,
        "users": total_users,
        "pageviews": total_pageviews,
        "bounce_rate": round(bounce_sum / bounce_count, 1) if bounce_count else None,
        "daily": daily,
    }


def fetch_site_analytics(site_key: str, days: int = 7) -> dict[str, Any]:
    site = get_site(site_key)
    client = get_client()

    result: dict[str, Any] = {
        "key": site.key,
        "label": site.label,
        "domain": site.domain,
        "webmaster": None,
        "metrika": None,
        "error": None,
    }

    try:
        _user_id, host = resolve_webmaster_host(client, site)
        host_id = host["host_id"]
        url = host.get("unicode_host_url") or host.get("ascii_host_url") or site.webmaster_host
        summary = webmaster_summary(client, _user_id, host_id)
        diagnostics = webmaster_diagnostics(client, _user_id, host_id)
        problems = [
            {"code": code, "severity": severity, "updated": updated}
            for code, severity, updated in active_problems(diagnostics)
        ]
        result["webmaster"] = {
            "url": f"https://webmaster.yandex.ru/site/{host_id}/",
            "site_url": str(url),
            "verified": bool(host.get("verified")),
            "indexed": summary.get("searchable_pages_count"),
            "excluded": summary.get("excluded_pages_count"),
            "sqi": summary.get("sqi"),
            "problems": problems,
        }
    except (Exception, SystemExit) as exc:
        result["error"] = f"Webmaster: {exc}"

    try:
        result["metrika"] = _safe_metrika(client, site, days)
    except (Exception, SystemExit) as exc:
        err = result.get("error") or ""
        result["error"] = f"{err}; Metrika: {exc}".strip("; ")

    return result


def fetch_overview(days: int = 7) -> dict[str, Any]:
    sites = []
    for key in sorted(load_sites()):
        try:
            sites.append(fetch_site_analytics(key, days=days))
        except (Exception, SystemExit) as exc:
            profile = load_sites()[key]
            sites.append(
                {
                    "key": key,
                    "label": profile.label,
                    "domain": profile.domain,
                    "webmaster": None,
                    "metrika": None,
                    "error": str(exc),
                }
            )
    return {"days": days, "sites": sites}


def list_yandex_sites() -> list[dict[str, str]]:
    return [
        {"key": site.key, "label": site.label, "domain": site.domain}
        for site in sorted(load_sites().values(), key=lambda s: s.key)
    ]
