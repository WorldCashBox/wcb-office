"""Read-only Sites snapshot -> Office. See docs/requests-module.md."""

import argparse
import asyncio
import json
import os
from collections import Counter
from datetime import UTC
from uuid import NAMESPACE_URL, uuid5

import asyncpg
from sqlalchemy import select

from app.database import SessionLocal
from app.models import AuditEvent, BotProfile, BotTurn, Inquiry, PlatformSite


def timestamp(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


async def reconcile(db, org, site, registry_id, leads, events, apply=False):
    """Match both immutable IDs. Never replace a live Office edit with an older snapshot."""
    office_id = await db.scalar(
        select(PlatformSite.id).where(PlatformSite.org_id == org, PlatformSite.site_key == site)
    )
    if not office_id or str(office_id) != str(registry_id):
        raise ValueError("Site registry mismatch")
    source = "site-" + site
    counts = Counter()
    imported = set()
    async for lead in leads:
        key, external = str(lead["id"]), str(lead["external_id"])
        imported.add(key)
        row = await db.get(Inquiry, (org, source, key))
        payload = json.loads(lead["payload"])
        if row:
            if (
                row.external_id != external
                or row.payload != payload
                or row.status != lead["status"]
                or timestamp(row.created_at) != timestamp(lead["created_at"])
            ):
                raise ValueError("Request conflict")
            counts["matched"] += 1
        else:
            if await db.scalar(
                select(Inquiry.id).where(
                    Inquiry.org_id == org, Inquiry.source == source, Inquiry.external_id == external
                )
            ):
                raise ValueError("Delivery identity conflict")
            counts["missing"] += 1
            if apply:
                db.add(
                    Inquiry(
                        org_id=org,
                        source=source,
                        id=key,
                        external_id=external,
                        payload=payload,
                        created_at=lead["created_at"],
                        status=lead["status"],
                    )
                )
    async for event in events:
        if event["entity_id"] not in imported:
            raise ValueError("Orphan status event")
        key = str(uuid5(NAMESPACE_URL, f"sites/audit/{org}/{site}/{event['id']}"))
        previous = await db.get(AuditEvent, key)
        meta = {
            "source": source,
            "actor_sub": event["actor_sub"],
            "request_id": event["request_id"],
            "result": event["result"],
            "metadata": json.loads(event["metadata"]),
        }
        if previous:
            if (
                previous.org_id != org
                or previous.entity_id != event["entity_id"]
                or previous.meta != meta
                or previous.action != event["action"]
                or timestamp(previous.created_at) != timestamp(event["created_at"])
            ):
                raise ValueError("History conflict")
            counts["history_matched"] += 1
        else:
            counts["history_missing"] += 1
            if apply:
                db.add(
                    AuditEvent(
                        id=key,
                        org_id=org,
                        entity_type="request",
                        entity_id=event["entity_id"],
                        created_at=event["created_at"],
                        action=event["action"],
                        meta=meta,
                    )
                )
    return counts


async def reconcile_bots(db, org, site, registry_id, profile, turns, apply=False):
    office_id = await db.scalar(
        select(PlatformSite.id).where(PlatformSite.org_id == org, PlatformSite.site_key == site)
    )
    if not office_id or str(office_id) != str(registry_id):
        raise ValueError("Site registry mismatch")
    counts = Counter()

    async def compare(model, key, values):
        counts["checked"] += 1
        row = await db.get(model, key)
        if row is None:
            counts["missing"] += 1
            if apply:
                db.add(model(org_id=org, site=site, **values))
            return
        for field, value in values.items():
            current = getattr(row, field)
            if field == "created_at":
                current, value = timestamp(current), timestamp(value)
            if current != value:
                raise ValueError("Bot snapshot conflict")

    if profile:
        await compare(BotProfile, (org, site), dict(profile))
    async for turn in turns:
        values = dict(turn)
        for field in ("external_id", "conversation_id"):
            values[field] = str(values[field])
        await compare(BotTurn, (org, site, values["external_id"]), values)
    return counts


async def run(args):
    legacy = await asyncpg.connect(os.environ["SITES_READONLY_DSN"])
    try:
        async with legacy.transaction(isolation="repeatable_read", readonly=True), SessionLocal() as db:
            ref = await legacy.fetchrow(
                "SELECT id,registry_id FROM site_refs WHERE org_id=$1 AND site_key=$2", args.org, args.site
            )
            if not ref:
                raise ValueError("Unknown source")

            async def scan(apply):
                if args.chatbots_only:
                    profile = await legacy.fetchrow(
                        "SELECT name,welcome,version,history_enabled FROM site_chatbots WHERE org_id=$1 AND site_id=$2",
                        args.org, ref["id"],
                    )
                    turns = legacy.cursor(
                        "SELECT external_id,conversation_id,message,answer,created_at FROM assistant_turns WHERE org_id=$1 AND site_id=$2",
                        args.org, ref["id"],
                    )
                    return await reconcile_bots(db, args.org, args.site, ref["registry_id"], profile, turns, apply)
                leads = legacy.cursor(
                    "SELECT id, external_id, payload, status, created_at FROM site_leads WHERE org_id=$1 AND site_id=$2",
                    args.org,
                    ref["id"],
                )
                history = legacy.cursor(
                    "SELECT * FROM audit_events WHERE org_id=$1 AND site_id=$2 AND entity_type='lead' AND action LIKE 'lead.status.%'",
                    args.org,
                    ref["id"],
                )
                return await reconcile(db, args.org, args.site, ref["registry_id"], leads, history, apply)

            counts = await scan(args.apply)
            if args.apply:
                await db.flush()
                db.expunge_all()
                checked = await scan(False)
                if checked["missing"] or checked["history_missing"]:
                    raise ValueError("Incomplete import")
                await db.commit()
                print("Verified", dict(checked))
            print("Snapshot", dict(counts))
            return 1 if args.verify and (counts["missing"] or counts["history_missing"]) else 0
    finally:
        await legacy.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--org", required=True)
    parser.add_argument("--site", required=True)
    parser.add_argument("--chatbots-only", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    try:
        raise SystemExit(asyncio.run(run(args)))
    except Exception as exc:
        # Never log DSNs, customer data or SQL bind parameters.
        raise SystemExit(f"Import stopped ({type(exc).__name__})") from None
