#!/usr/bin/env python3
"""Add office.demo.worldcashbox.ru to Hub edge (billing-nginx) + UFW + certbot.

Uploads _remote_nginx_patch.py and runs two passes (HTTP for ACME, then SSL).
"""
from __future__ import annotations

import sys
from pathlib import Path

import paramiko

KEY = Path(r"C:\Users\Dmitry\Dev\wcb\internal\platform\content-hub\deploy\keys\deploy_key")
HOST = "155.212.132.213"
REMOTE_PATCH = Path(__file__).with_name("_remote_nginx_patch.py")


def run(c: paramiko.SSHClient, cmd: str, label: str = "") -> int:
    if label:
        print("====", label)
    stdin, stdout, stderr = c.exec_command(cmd)
    code = stdout.channel.recv_exit_status()
    out, err = stdout.read(), stderr.read()
    if out:
        sys.stdout.buffer.write(out if out.endswith(b"\n") else out + b"\n")
    if err:
        sys.stdout.buffer.write(err)
    return code


def main() -> None:
    key = paramiko.RSAKey.from_private_key_file(str(KEY))
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HOST, username="root", pkey=key, timeout=30, allow_agent=False, look_for_keys=False)

    sftp = c.open_sftp()
    sftp.put(str(REMOTE_PATCH), "/tmp/demo_nginx_patch.py")
    sftp.close()

    if (
        run(
            c,
            "ufw allow from 172.16.0.0/12 to any port 8022 proto tcp comment 'office-demo-api docker'; "
            "ufw allow from 172.16.0.0/12 to any port 3032 proto tcp comment 'office-demo-web docker'; "
            "docker exec billing-nginx sh -c "
            "'nc -z -w 3 172.19.0.1 8022 && echo OK8022 || echo FAIL8022; "
            "nc -z -w 3 172.19.0.1 3032 && echo OK3032 || echo FAIL3032'",
            "ufw",
        )
        != 0
    ):
        raise SystemExit(1)

    if run(c, "python3 /tmp/demo_nginx_patch.py", "nginx pass1") != 0:
        raise SystemExit(1)
    run(c, "sleep 3")

    run(
        c,
        "test -f /etc/letsencrypt/live/office.demo.worldcashbox.ru/fullchain.pem && echo CERT_OK || "
        "certbot certonly --webroot -w /var/www/certbot "
        "-d office.demo.worldcashbox.ru --non-interactive --agree-tos "
        "-m admin@worldcashbox.ru",
        "certbot",
    )

    if run(c, "python3 /tmp/demo_nginx_patch.py", "nginx pass2") != 0:
        raise SystemExit(1)
    run(c, "sleep 3")

    run(
        c,
        "curl -sI https://office.demo.worldcashbox.ru/ | head -n 15; echo; "
        "curl -s https://office.demo.worldcashbox.ru/api/v1/auth/public-config; echo",
        "smoke",
    )
    c.close()
    print("DONE")


if __name__ == "__main__":
    main()
