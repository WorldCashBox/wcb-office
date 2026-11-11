"""The server-side deliverer (deploy/infra/wcb-alert-office) signs what the API accepts."""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))
sys.path.insert(0, str(ROOT))

from sqlalchemy import select  # noqa: E402

from app.models import InfraEvent, InfraSnapshot  # noqa: E402
from tests.test_infra_monitoring import (  # noqa: E402, F401
    SECRET,
    count,
    db_url,
    env,
    event,
    report,
)

SCRIPT = ROOT / "deploy" / "infra" / "wcb-alert-office"


@pytest.fixture()
def live(env):
    """Real HTTP server around the same app, so the script goes through urllib."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(env.app, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    env.url = f"http://127.0.0.1:{port}/api/v1/infra"
    yield env
    server.should_exit = True
    thread.join(timeout=5)


def run_script(tmp_path, env_text, url, *args, stdin=b""):
    env_file = tmp_path / "alert.env"
    env_file.write_text(env_text.replace("{url}", url), encoding="utf-8")
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        input=stdin,
        capture_output=True,
        env={**{k: v for k, v in os.environ.items() if k in ("SYSTEMROOT", "SystemRoot", "TEMP", "TMP")},
             "WCB_ALERT_ENV": str(env_file), "PATH": ""},
        timeout=30,
    )


GOOD_ENV = f"# comment\nINFRA_EVENTS_SECRET={SECRET}\nINFRA_URL={{url}}\n"


def test_script_event_is_accepted_by_api(live, tmp_path):
    r = run_script(tmp_path, GOOD_ENV, live.url, stdin=json.dumps(event(level="crit")).encode())
    assert r.returncode == 0, r.stderr
    assert count(live, InfraEvent) == 1
    # a second delivery of the same event is a success too (idempotent)
    r = run_script(tmp_path, GOOD_ENV, live.url, stdin=json.dumps(event(level="crit")).encode())
    assert r.returncode == 0 and count(live, InfraEvent) == 1


def test_script_report_is_accepted_by_api(live, tmp_path):
    f = tmp_path / "report.json"
    f.write_text(json.dumps(report()), encoding="utf-8")
    r = run_script(tmp_path, GOOD_ENV, live.url, "report", str(f))
    assert r.returncode == 0, r.stderr
    assert count(live, InfraSnapshot) == 1


def test_script_fails_without_leaking_secret(live, tmp_path):
    body = json.dumps(event()).encode()
    wrong = run_script(tmp_path, "INFRA_EVENTS_SECRET=wrong-secret\nINFRA_URL={url}\n", live.url, stdin=body)
    assert wrong.returncode == 1 and b"401" in wrong.stderr
    assert b"wrong-secret" not in wrong.stdout + wrong.stderr
    nosecret = run_script(tmp_path, "INFRA_URL={url}\n", live.url, stdin=body)
    assert nosecret.returncode == 1
    down = run_script(tmp_path, GOOD_ENV, "http://127.0.0.1:1/api/v1/infra", stdin=body)
    assert down.returncode == 1 and SECRET.encode() not in down.stdout + down.stderr
    assert run_script(tmp_path, GOOD_ENV, live.url, stdin=b"not json").returncode == 2
    assert run_script(tmp_path, GOOD_ENV, live.url, "bogus").returncode == 2
    assert count(live, InfraEvent) == 0
