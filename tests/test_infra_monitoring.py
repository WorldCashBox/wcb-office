"""Server monitoring intake: signature, idempotency, retention, access, subscribers.

DB-backed tests need the disposable Postgres (127.0.0.1:5435 / wcb_office_test, see
tests/support/disposable_db.py); they start it with Docker when the port is closed and
skip when neither is available.
"""

import asyncio
import hashlib
import hmac
import json
import socket
import sys
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))
sys.path.insert(0, str(ROOT))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import delete, func, select, text  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from app.config import settings  # noqa: E402
from app.database import get_db  # noqa: E402
from app.dependencies import get_current_user  # noqa: E402
from app.models import (  # noqa: E402
    Base,
    InfraEvent,
    InfraSnapshot,
    Notification,
    NotificationDelivery,
    NotificationPreference,
    User,
)
from app.routers import infra as infra_router  # noqa: E402
from app.services import infra_monitoring as svc  # noqa: E402
from app.services import notification_prefs as prefs  # noqa: E402
from tests.support.disposable_db import (  # noqa: E402
    DISPOSABLE_URL,
    start_disposable_postgres,
    stop_disposable_postgres,
)

SECRET = "test-infra-secret"
EVENTS = "/api/v1/infra/events"
REPORT = "/api/v1/infra/report"


def _port_open() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", 5435), timeout=1):
            return True
    except OSError:
        return False


@pytest.fixture(scope="module")
def db_url():
    started = False
    if not _port_open():
        try:
            start_disposable_postgres()
            started = True
        except Exception as exc:  # noqa: BLE001
            pytest.skip(f"disposable Postgres unavailable: {exc}")

    async def create():
        engine = create_async_engine(DISPOSABLE_URL, poolclass=NullPool)
        async with engine.begin() as conn:
            # a reused disposable DB may hold an older shape of the infra tables
            await conn.run_sync(
                lambda c: Base.metadata.drop_all(
                    c, tables=[InfraEvent.__table__, InfraSnapshot.__table__]
                )
            )
            await conn.run_sync(Base.metadata.create_all)
        await engine.dispose()

    asyncio.run(create())
    yield DISPOSABLE_URL
    if started:
        stop_disposable_postgres()


@pytest.fixture()
def env(db_url, monkeypatch):
    engine = create_async_engine(db_url, poolclass=NullPool)
    maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    monkeypatch.setattr(settings, "infra_events_secret", SECRET)
    monkeypatch.setattr(settings, "notify_url", "")

    def run(coro_fn):
        async def go():
            async with maker() as s:
                return await coro_fn(s)

        return asyncio.run(go())

    async def reset(s):
        for model in (NotificationDelivery, Notification, NotificationPreference, InfraEvent, InfraSnapshot):
            await s.execute(delete(model))
        await s.execute(delete(User).where(User.email.like("infra-test-%")))
        await s.commit()

    run(reset)

    app = FastAPI()
    app.include_router(infra_router.router, prefix="/api/v1")

    async def _db():
        async with maker() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    ns = type("Env", (), {})()
    ns.run, ns.app, ns.client = run, app, TestClient(app)
    ns.users = {}

    async def add_users(s):
        for name, role, org in (
            ("admin", "admin", "wcb"),
            ("integrator", "integrator", "wcb"),
            ("manager", "manager", "wcb"),
            ("admin2", "admin", "wcb"),
            ("outsider", "admin", "acme"),
        ):
            u = User(email=f"infra-test-{name}@example.com", password_hash="x", name=name, role=role, org_id=org)
            s.add(u)
            await s.flush()
            ns.users[name] = u.id
        await s.commit()

    run(add_users)

    def as_user(name):
        if name is None:
            app.dependency_overrides.pop(get_current_user, None)
            return

        async def _user():
            async with maker() as s:
                return await s.get(User, ns.users[name])

        app.dependency_overrides[get_current_user] = _user

    ns.as_user = as_user
    yield ns
    asyncio.run(engine.dispose())


def signed(path, payload, *, secret=SECRET, ts=None, producer="infra", body=None):
    raw = body if body is not None else json.dumps(payload).encode()
    ts = str(int(time.time()) if ts is None else ts)
    sig = hmac.new(secret.encode(), f"{ts}.POST.{path}.".encode() + raw, hashlib.sha256).hexdigest()
    return {
        "content": raw,
        "headers": {
            "Content-Type": "application/json",
            "X-Notify-Producer": producer,
            "X-Notify-Timestamp": ts,
            "X-Notify-Signature": sig,
        },
    }


def event(**kw):
    base = {
        "id": "20261111T100000-aaaa0001",
        "ts": "2026-11-11T10:00:00Z",
        "host": "wcb-1",
        "level": "warn",
        "key": "disk.root",
        "title": "Диск / заполнен на 86%",
        "text": "Свободно 4 ГБ",
    }
    base.update(kw)
    return base


def report(**kw):
    base = {
        "version": 1,
        "host": "wcb-1",
        "updated": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "summary": {"worst": "warn"},
        "checks": [
            {"key": "disk.root", "check": "disk", "mode": "fast", "name": "Диск /", "status": "warn",
             "value": "86%", "title": "мало места", "ts": "2026-11-11T10:00:00Z"},
            {"key": "mem", "check": "mem", "mode": "fast", "name": "Память", "status": "ok", "value": 41},
        ],
    }
    base.update(kw)
    return base


def post(env, path, payload, **kw):
    return env.client.post(path, **signed(path, payload, **kw))


def count(env, model):
    async def q(s):
        return (await s.execute(select(func.count()).select_from(model))).scalar_one()

    return env.run(q)


# --- signature -------------------------------------------------------------------------


def test_valid_signature_is_accepted_and_stored(env):
    r = post(env, EVENTS, event())
    assert r.status_code == 200 and r.json() == {"accepted": True, "duplicate": False}
    assert count(env, InfraEvent) == 1


@pytest.mark.parametrize(
    "case",
    ["wrong_secret", "stale", "future", "other_producer", "tampered", "no_headers", "other_path"],
)
def test_bad_signature_is_rejected(env, case):
    kw = {}
    if case == "wrong_secret":
        kw["secret"] = "nope"
    elif case == "stale":
        kw["ts"] = int(time.time()) - 301
    elif case == "future":
        kw["ts"] = int(time.time()) + 301
    elif case == "other_producer":
        kw["producer"] = "hub"
    if case == "tampered":
        args = signed(EVENTS, event())
        args["content"] += b" "
        r = env.client.post(EVENTS, **args)
    elif case == "no_headers":
        r = env.client.post(EVENTS, content=json.dumps(event()).encode())
    elif case == "other_path":
        args = signed(REPORT, event())  # signature for another endpoint
        r = env.client.post(EVENTS, **args)
    else:
        r = post(env, EVENTS, event(), **kw)
    assert r.status_code == 401
    assert count(env, InfraEvent) == 0


def test_empty_secret_disables_intake(env, monkeypatch):
    monkeypatch.setattr(settings, "infra_events_secret", "")
    assert post(env, EVENTS, event(), secret="").status_code == 401
    assert post(env, REPORT, report(), secret="").status_code == 401
    assert count(env, InfraEvent) == 0 and count(env, InfraSnapshot) == 0


def test_body_limits_and_schema(env):
    big = event(text="x" * 4001)
    assert post(env, EVENTS, big).status_code == 422
    assert post(env, EVENTS, event(level="fatal")).status_code == 422
    assert post(env, EVENTS, event(key="bad key!")).status_code == 422
    assert post(env, EVENTS, event(title="t" * 301)).status_code == 422
    assert post(env, EVENTS, event(ts="не дата")).status_code == 422
    assert post(env, EVENTS, None, body=b"x" * (svc.MAX_EVENT_BODY + 1)).status_code == 413
    assert post(env, REPORT, report(checks=[])).status_code == 200
    assert post(env, REPORT, report(checks=[{"key": "a", "status": "boom"}])).status_code == 422
    assert post(env, REPORT, report(checks=[{"key": "a", "status": "ok"}] * 501)).status_code == 422
    assert count(env, InfraEvent) == 0


def test_text_is_stored_as_plain_text(env):
    post(env, EVENTS, event(title="<b>x</b>\x00\x07", text="<script>alert(1)</script>\x1b[31m"))
    async def one(s):
        return (await s.execute(select(InfraEvent))).scalar_one()

    row = env.run(one)
    assert row.title == "<b>x</b>"  # tags are kept as literal text, control characters dropped
    assert "\x1b" not in row.text and "<script>" in row.text


# --- idempotency -------------------------------------------------------------------------


def test_duplicate_event_id_is_not_stored_or_notified_twice(env):
    assert post(env, EVENTS, event()).json()["duplicate"] is False
    first = count(env, Notification)
    assert first == 3  # admin, integrator, admin2 (not manager, not outsider)
    again = post(env, EVENTS, event(title="другой текст, тот же id"))
    assert again.status_code == 200 and again.json()["duplicate"] is True
    assert count(env, InfraEvent) == 1
    assert count(env, Notification) == first


# --- retention ---------------------------------------------------------------------------


def test_snapshot_history_is_trimmed_per_host(env, monkeypatch):
    monkeypatch.setattr(svc, "SNAPSHOT_HISTORY", 3)
    for i in range(5):
        assert post(env, REPORT, report(summary={"i": i})).status_code == 200
    assert post(env, REPORT, report(host="other")).status_code == 200

    async def rows(s):
        return (await s.execute(select(InfraSnapshot).order_by(InfraSnapshot.received_at))).scalars().all()

    kept = env.run(rows)
    mine = [r for r in kept if r.host == "wcb-1"]
    assert len(mine) == 3 and len(kept) == 4
    assert [r.report["summary"]["i"] for r in mine] == [2, 3, 4]


def test_old_events_are_pruned_on_report(env):
    old = event(id="old-1", ts=(datetime.now(UTC) - timedelta(days=svc.EVENT_RETENTION_DAYS + 5)).isoformat())
    post(env, EVENTS, old)
    post(env, EVENTS, event(id="new-1", ts=datetime.now(UTC).isoformat()))
    assert count(env, InfraEvent) == 2
    post(env, REPORT, report())
    assert count(env, InfraEvent) == 1


# --- reading and access ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "who,code",
    [("admin", 200), ("integrator", 200), ("manager", 403), ("outsider", 403), (None, 401)],
)
def test_read_access_wcb_admins_only(env, who, code):
    env.as_user(who)
    assert env.client.get("/api/v1/infra/status").status_code == code
    assert env.client.get("/api/v1/infra/events").status_code == code


def test_status_summary_and_staleness(env):
    env.as_user("admin")
    empty = env.client.get("/api/v1/infra/status").json()
    assert empty == {"has_data": False, "worst": None, "stale": False, "hosts": []}

    post(env, REPORT, report())
    s = env.client.get("/api/v1/infra/status").json()
    assert s["has_data"] and s["worst"] == "warn" and s["stale"] is False
    host = s["hosts"][0]
    assert host["host"] == "wcb-1" and host["counts"]["warn"] == 1 and len(host["checks"]) == 2

    old = (datetime.now(UTC) - timedelta(minutes=31)).strftime("%Y-%m-%dT%H:%M:%SZ")
    post(env, REPORT, report(updated=old, checks=[{"key": "a", "status": "crit", "name": "A"}]))
    s = env.client.get("/api/v1/infra/status").json()
    assert s["stale"] is True and s["worst"] == "crit"  # latest snapshot wins


def test_events_filters_and_paging(env):
    base = datetime(2026, 11, 1, tzinfo=UTC)
    rows = [
        ("e1", "warn", "disk.root", 0),
        ("e2", "crit", "disk.root", 1),
        ("e3", "ok", "disk.root", 2),
        ("e4", "warn", "backup.daily", 3),
        ("e5", "info", "digest.daily", 4),
    ]
    for eid, lvl, key, day in rows:
        post(env, EVENTS, event(id=eid, level=lvl, key=key, ts=(base + timedelta(days=day)).isoformat()))
    env.as_user("admin")
    get = lambda **q: env.client.get("/api/v1/infra/events", params=q).json()  # noqa: E731
    all_ = get()
    assert all_["total"] == 5 and [i["id"] for i in all_["items"]][0]  # newest first
    assert [i["title"] for i in all_["items"]][0] == "Диск / заполнен на 86%"
    assert get(level="warn,crit")["total"] == 3
    assert get(key="disk.")["total"] == 3
    assert get(key="disk_")["total"] == 0  # LIKE wildcard is escaped
    assert get(since=(base + timedelta(days=3)).isoformat())["total"] == 2
    assert get(until=(base + timedelta(days=1)).isoformat())["total"] == 2
    page = get(limit=2, offset=2)
    assert page["total"] == 5 and len(page["items"]) == 2
    assert env.client.get("/api/v1/infra/events", params={"limit": 500}).status_code == 422


# --- subscribers and levels ------------------------------------------------------------------


def notifications(env):
    async def q(s):
        return (await s.execute(select(Notification))).scalars().all()

    return env.run(q)


def test_defaults_infra_alerts_on_digest_off():
    d = prefs.merged(None)["kinds"]
    assert d["infra_alerts"] == {"enabled": True}
    assert d["infra_digest"] == {"enabled": False}


@pytest.mark.parametrize("level,priority,title", [
    ("warn", "normal", "Сервер: требует внимания"),
    ("crit", "high", "Сервер: проблема"),
    ("ok", "normal", "Сервер: снова в порядке"),
])
def test_alert_levels_reach_wcb_admins(env, level, priority, title):
    post(env, EVENTS, event(level=level))
    rows = notifications(env)
    assert {r.user_id for r in rows} == {env.users["admin"], env.users["integrator"], env.users["admin2"]}
    r = rows[0]
    assert (r.priority, r.title, r.source, r.entity_url, r.org_id) == (priority, title, "infra", "/infra", "wcb")
    assert r.body == "Диск / заполнен на 86%"  # no hostname, no raw details


def test_personal_switch_and_digest_default(env):
    async def switch_off(s):
        await prefs.put_prefs(s, env.users["admin2"], "wcb", {"kinds": {"infra_alerts": {"enabled": False}}})
        await prefs.put_prefs(s, env.users["integrator"], "wcb", {"kinds": {"infra_digest": {"enabled": True}}})
        await s.commit()

    env.run(switch_off)
    post(env, EVENTS, event(id="w1", level="warn"))
    assert {r.user_id for r in notifications(env)} == {env.users["admin"], env.users["integrator"]}

    post(env, EVENTS, event(id="i1", level="info", key="digest.daily", title="Сводка за сутки"))
    digest = [r for r in notifications(env) if r.title == "Сервер: сводка"]
    assert [r.user_id for r in digest] == [env.users["integrator"]]  # digest is opt-in


def test_report_does_not_notify(env):
    post(env, REPORT, report())
    assert count(env, Notification) == 0


# --- Notify inbox mode (production: NOTIFY_INBOX=true) ------------------------------------


def _notify_mode(monkeypatch, send):
    from app.services import notify_client

    monkeypatch.setattr(settings, "notify_url", "http://127.0.0.1:8060")
    monkeypatch.setattr(settings, "notify_producer_secret", "s")
    monkeypatch.setattr(settings, "notify_inbox", True)
    monkeypatch.setattr(notify_client, "send_event", send)


def test_notify_inbox_mode_sends_to_notify_without_local_rows(env, monkeypatch):
    """Admins with no preference rows get the alert; it lives in Notify, not Office's table."""
    from unittest.mock import AsyncMock

    send = AsyncMock(return_value={"id": "n1", "created": True})
    _notify_mode(monkeypatch, send)
    assert post(env, EVENTS, event(level="crit")).status_code == 200
    assert count(env, NotificationPreference) == 0
    assert send.await_count == 3
    payloads = [c.args[0] for c in send.await_args_list]
    assert {p["recipients"][0] for p in payloads} == {
        f"infra-test-{n}@example.com" for n in ("admin", "integrator", "admin2")
    }
    p = payloads[0]
    assert (p["kind"], p["org_id"], p["priority"], p["entity_url"]) == ("office.infra_alerts", "wcb", "high", "/infra")
    assert count(env, Notification) == 0  # expected: the inbox is owned by Notify


def test_notify_failure_keeps_alert_in_office_outbox(env, monkeypatch):
    from unittest.mock import AsyncMock

    _notify_mode(monkeypatch, AsyncMock(side_effect=RuntimeError("notify down")))
    assert post(env, EVENTS, event(level="warn")).status_code == 200
    rows = notifications(env)
    assert len(rows) == 3 and all(r.forwarded_at is None for r in rows)  # notify_outbox re-sends them


# --- human fields: host_label, hint, check groups --------------------------------------------


def test_new_event_fields_are_stored_and_shape_the_notification(env):
    ev = event(level="crit", host_label="Сервер WCB", hint="Проверьте бэкап до вечера")
    assert post(env, EVENTS, ev).status_code == 200
    env.as_user("admin")
    item = env.client.get("/api/v1/infra/events").json()["items"][0]
    assert (item["host_label"], item["hint"]) == ("Сервер WCB", "Проверьте бэкап до вечера")
    n = notifications(env)[0]
    assert n.title == "Сервер WCB: проблема"
    assert n.body == "Диск / заполнен на 86%\nПроверьте бэкап до вечера"
    assert "wcb-1" not in n.title + n.body


def test_old_event_format_still_works(env):
    assert post(env, EVENTS, event()).status_code == 200
    env.as_user("admin")
    item = env.client.get("/api/v1/infra/events").json()["items"][0]
    assert item["host_label"] is None and item["hint"] is None
    assert notifications(env)[0].title == "Сервер: требует внимания"


def test_report_keeps_group_hint_and_host_label(env):
    checks = [
        {"key": "a", "name": "A", "status": "ok", "group": "sites", "hint": "ничего"},
        {"key": "b", "name": "B", "status": "warn", "group": "backup", "hint": "<b>сделать</b>\x00"},
        {"key": "c", "name": "C", "status": "ok"},  # old format: no group, no hint
    ]
    assert post(env, REPORT, report(host_label="Сервер WCB", checks=checks)).status_code == 200
    env.as_user("admin")
    host = env.client.get("/api/v1/infra/status").json()["hosts"][0]
    assert host["host_label"] == "Сервер WCB"
    by = {c["key"]: c for c in host["checks"]}
    assert (by["a"]["group"], by["b"]["hint"]) == ("sites", "<b>сделать</b>")
    assert by["c"].get("group") is None and by["c"].get("hint") is None
    assert post(env, REPORT, report(checks=[{"key": "x", "status": "ok", "hint": "h" * 501}])).status_code == 422
    assert post(env, EVENTS, event(id="h1", hint="h" * 501)).status_code == 422
