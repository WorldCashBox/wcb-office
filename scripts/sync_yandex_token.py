#!/usr/bin/env python3
"""Sync YANDEX_OAUTH_TOKEN from local .yandex/credentials to office production .env."""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import paramiko

ROOT = Path(__file__).resolve().parents[1]
WORLDASH = ROOT.parent
CREDENTIALS = WORLDASH / ".yandex" / "credentials.local.json"
# Same VPS as Content Hub — reuse hub deploy key if office has none
HUB_DEPLOY_KEY = WORLDASH / "Content Hub" / "deploy" / "keys" / "deploy_key"
OFFICE_DEPLOY_KEY = ROOT / "deploy" / "keys" / "deploy_key"
HOST = "155.212.132.213"
USER = "root"
APP_DIR = "/opt/wcb-office"


def load_token() -> str:
    if not CREDENTIALS.exists():
        raise SystemExit(f"Missing {CREDENTIALS}")
    token = str(json.loads(CREDENTIALS.read_text(encoding="utf-8")).get("oauth_token", "")).strip()
    if not token:
        raise SystemExit("oauth_token is empty in credentials.local.json")
    return token


def upsert_env_line(content: str, key: str, value: str) -> str:
    line = f"{key}={value}"
    pattern = re.compile(rf"^{re.escape(key)}=.*$", re.MULTILINE)
    if pattern.search(content):
        return pattern.sub(line, content)
    if content and not content.endswith("\n"):
        content += "\n"
    return content + line + "\n"


def run(client: paramiko.SSHClient, cmd: str) -> str:
    print(f"$ {cmd}")
    _, stdout, stderr = client.exec_command(cmd, get_pty=True)
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    code = stdout.channel.recv_exit_status()
    if out:
        print(out.encode("ascii", errors="replace").decode("ascii"))
    if err:
        print(err.encode("ascii", errors="replace").decode("ascii"), file=sys.stderr)
    if code != 0:
        raise RuntimeError(f"Command failed ({code}): {cmd}")
    return out


def main() -> None:
    key_path = OFFICE_DEPLOY_KEY if OFFICE_DEPLOY_KEY.exists() else HUB_DEPLOY_KEY
    if not key_path.exists():
        raise SystemExit(f"Missing deploy key: {key_path}")

    token = load_token()
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    print(f"Connecting to {USER}@{HOST}...")
    client.connect(HOST, username=USER, pkey=paramiko.RSAKey.from_private_key_file(str(key_path)), timeout=30)

    env_path = f"{APP_DIR}/.env"
    current = run(client, f"cat {env_path}")
    updated = upsert_env_line(current, "YANDEX_OAUTH_TOKEN", token)
    if updated == current:
        print("YANDEX_OAUTH_TOKEN already up to date")
    else:
        # Write via sftp to avoid shell escaping issues
        sftp = client.open_sftp()
        with sftp.file(env_path, "w") as f:
            f.write(updated)
        sftp.close()
        print("Updated .env with YANDEX_OAUTH_TOKEN")

    run(client, "pm2 restart wcb-office-api --update-env")
    client.close()
    print("Done — analytics token on office API")


if __name__ == "__main__":
    main()
