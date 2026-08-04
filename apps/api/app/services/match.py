"""Match live inventory items to curated resources."""
from __future__ import annotations

from typing import Any
from urllib.parse import urlparse


def _norm_host(value: str) -> str:
    text = (value or "").strip().lower()
    if not text:
        return ""
    if "://" in text:
        host = urlparse(text).hostname or ""
        return host.lower().removeprefix("www.")
    return text.removeprefix("www.").split("/")[0]


def resource_keys(name: str, url: str) -> set[str]:
    keys = set()
    n = (name or "").strip().lower()
    if n:
        keys.add(n)
        keys.add(_norm_host(n))
    u = _norm_host(url or "")
    if u:
        keys.add(u)
    return {k for k in keys if k}


def unmatched_regru(domains: list[dict[str, Any]], resources: list[Any]) -> list[dict[str, Any]]:
    known: set[str] = set()
    for r in resources:
        known |= resource_keys(getattr(r, "name", ""), getattr(r, "url", ""))
    out: list[dict[str, Any]] = []
    for item in domains:
        domain = str(item.get("domain") or "")
        key = _norm_host(domain)
        if key and key not in known:
            out.append({"kind": "domain", "label": domain, **item})
    return out


def unmatched_beget(servers: list[dict[str, Any]], resources: list[Any]) -> list[dict[str, Any]]:
    known_names: set[str] = set()
    known_ips: set[str] = set()
    for r in resources:
        known_names |= resource_keys(getattr(r, "name", ""), getattr(r, "url", ""))
        notes = (getattr(r, "notes", "") or "").lower()
        for part in notes.replace(",", " ").split():
            if part.count(".") == 3 and all(p.isdigit() for p in part.split(".")):
                known_ips.add(part)
    out: list[dict[str, Any]] = []
    for item in servers:
        name = str(item.get("name") or "").lower()
        ip = str(item.get("ip") or "")
        if name in known_names or (ip and ip in known_ips):
            continue
        # also match if any resource notes/url mention the IP
        if ip and any(ip in (getattr(r, "notes", "") or "") or ip in (getattr(r, "url", "") or "") for r in resources):
            continue
        out.append({"kind": "vps", "label": item.get("name") or ip or "VPS", **item})
    return out


def unmatched_wazzup(channels: list[dict[str, Any]], resources: list[Any]) -> list[dict[str, Any]]:
    known: set[str] = set()
    for r in resources:
        known |= resource_keys(getattr(r, "name", ""), getattr(r, "url", ""))
        notes = (getattr(r, "notes", "") or "").lower()
        known.add(notes)
        for part in notes.replace(",", " ").replace("/", " ").split():
            if part:
                known.add(part)
    out: list[dict[str, Any]] = []
    for item in channels:
        cid = str(item.get("channelId") or "").lower()
        plain = str(item.get("plainId") or "").lower()
        transport = str(item.get("transport") or "").lower()
        name = str(item.get("name") or "").lower()
        needles = {cid, plain, name, f"{transport}:{plain}".strip(":")}
        if any(n and n in known for n in needles):
            continue
        if any(n and n in " ".join(known) for n in (cid, plain) if n):
            continue
        out.append(
            {
                "kind": "channel",
                "label": item.get("name") or item.get("plainId") or item.get("channelId") or "channel",
                **item,
            }
        )
    return out
