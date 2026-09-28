#!/usr/bin/env python3
"""Deploy Office static demo to Beget VPS (*.demo tradition)."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import paramiko

HOST = "45.11.92.217"
USER = "root"
KEY_PATH = Path(r"C:\Users\Dmitry\Dev\wcb\internal\sites\digital\deploy\keys\deploy_key")
DEMO_ROOT = Path(__file__).resolve().parents[1]
DIST = DEMO_ROOT / "dist"
DOMAIN = "office.demo.worldcashbox.ru"
REMOTE_ROOT = f"/var/www/{DOMAIN}"
NGINX_AVAIL = f"/etc/nginx/sites-available/{DOMAIN}"
NGINX_ENABLED = f"/etc/nginx/sites-enabled/{DOMAIN}"

NGINX_CONF = f"""server {{
    listen 80;
    listen [::]:80;
    server_name {DOMAIN};

    root {REMOTE_ROOT};
    index index.html;

    location / {{
        try_files $uri $uri/ /index.html;
    }}

    location ~* \\.(css|js|jpg|jpeg|png|gif|ico|woff2|woff|svg)$ {{
        expires 7d;
        add_header Cache-Control "public";
        try_files $uri =404;
    }}
}}
"""


def ensure_remote_dir(sftp: paramiko.SFTPClient, path: str) -> None:
    parts = path.strip("/").split("/")
    cur = ""
    for part in parts:
        cur += "/" + part
        try:
            sftp.stat(cur)
        except FileNotFoundError:
            sftp.mkdir(cur)


def run(client: paramiko.SSHClient, cmd: str) -> tuple[int, str, str]:
    stdin, stdout, stderr = client.exec_command(cmd)
    code = stdout.channel.recv_exit_status()
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    return code, out, err


def build() -> None:
    print("building…")
    subprocess.check_call(["npm", "run", "build"], cwd=str(DEMO_ROOT), shell=sys.platform == "win32")
    if not DIST.is_dir() or not (DIST / "index.html").exists():
        raise SystemExit(f"missing build output: {DIST}")


def main() -> None:
    build()

    if not KEY_PATH.exists():
        raise SystemExit(f"missing deploy key: {KEY_PATH}")

    key = paramiko.Ed25519Key.from_private_key_file(str(KEY_PATH))
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        HOST,
        username=USER,
        pkey=key,
        timeout=30,
        allow_agent=False,
        look_for_keys=False,
    )
    print("connected")

    run(client, f"mkdir -p {REMOTE_ROOT}")
    run(client, f"find {REMOTE_ROOT} -mindepth 1 -delete")

    sftp = client.open_sftp()
    ensure_remote_dir(sftp, REMOTE_ROOT)

    for path in sorted(DIST.rglob("*")):
        rel = path.relative_to(DIST).as_posix()
        remote = f"{REMOTE_ROOT}/{rel}"
        if path.is_dir():
            ensure_remote_dir(sftp, remote)
            continue
        parent = remote.rsplit("/", 1)[0]
        ensure_remote_dir(sftp, parent)
        sftp.put(str(path), remote)
        print(f"put {rel} ({path.stat().st_size})")

    with sftp.file(NGINX_AVAIL, "w") as f:
        f.write(NGINX_CONF)
    print("nginx conf written")
    sftp.close()

    cmds = [
        f"ln -sfn {NGINX_AVAIL} {NGINX_ENABLED}",
        "nginx -t",
        "systemctl reload nginx",
        f"ls -la {REMOTE_ROOT}",
        (
            f"certbot --nginx -d {DOMAIN} --non-interactive --agree-tos "
            f"-m admin@worldcashbox.ru --redirect"
        ),
    ]
    for cmd in cmds:
        print(">>", cmd)
        code, out, err = run(client, cmd)
        print(code)
        if out.strip():
            print(out)
        if err.strip():
            print(err)

    client.close()
    print(f"DONE https://{DOMAIN}")


if __name__ == "__main__":
    main()
