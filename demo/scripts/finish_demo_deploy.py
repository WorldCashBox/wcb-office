#!/usr/bin/env python3
"""Finish demo: fix API deps, nginx, certbot, smoke test."""
from __future__ import annotations

import sys
from pathlib import Path

import paramiko

KEY = Path(r"C:\Users\Dmitry\Dev\wcb\internal\platform\content-hub\deploy\keys\deploy_key")
HUB = "155.212.132.213"
APP = "/opt/wcb-office-demo"


def main() -> None:
    key = paramiko.RSAKey.from_private_key_file(str(KEY))
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HUB, username="root", pkey=key, timeout=30, allow_agent=False, look_for_keys=False)

    def run(cmd: str, timeout: int = 300) -> str:
        print(">>", cmd[:180])
        stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
        code = stdout.channel.recv_exit_status()
        out = stdout.read().decode("utf-8", errors="replace")
        err = stderr.read().decode("utf-8", errors="replace")
        sys.stdout.buffer.write((out[-3000:] + "\n").encode("utf-8", errors="replace"))
        if err.strip():
            sys.stdout.buffer.write(("ERR:\n" + err[-1500:] + "\n").encode("utf-8", errors="replace"))
        if code != 0:
            raise SystemExit(f"fail {code}: {cmd}")
        return out

    # ensure multipart in requirements on server + install
    run(f"grep -q python-multipart {APP}/requirements.txt || echo python-multipart>=0.0.9 >> {APP}/requirements.txt")
    run(f"{APP}/.venv/bin/pip install -q 'python-multipart>=0.0.9'")
    run(f"cd {APP} && PYTHONPATH=apps/api {APP}/.venv/bin/python scripts/seed_demo.py")
    run("pm2 restart wcb-office-demo-api --update-env")
    run("sleep 2; ss -lntp | grep 8022 || true")
    run("curl -s http://127.0.0.1:8022/api/v1/health")

    # write TASKS_API_URL for next process
    run(
        f"grep -q '^TASKS_API_URL=' {APP}/apps/web/.env.local 2>/dev/null "
        f"|| echo TASKS_API_URL=http://127.0.0.1:3003 > {APP}/apps/web/.env.local"
    )
    run("pm2 restart wcb-office-demo-web --update-env")

    # nginx HTTP bootstrap + cert
    run(
        f"cp {APP}/deploy/nginx-office-demo.conf /etc/nginx/sites-available/office.demo.worldcashbox.ru"
    )
    run(
        "ln -sfn /etc/nginx/sites-available/office.demo.worldcashbox.ru "
        "/etc/nginx/sites-enabled/office.demo.worldcashbox.ru"
    )
    run(
        r"""python3 - <<'PY'
from pathlib import Path
cert=Path('/etc/letsencrypt/live/office.demo.worldcashbox.ru/fullchain.pem')
p=Path('/etc/nginx/sites-available/office.demo.worldcashbox.ru')
if not cert.exists():
    p.write_text('''server {
    listen 80;
    listen [::]:80;
    server_name office.demo.worldcashbox.ru;
    client_max_body_size 20M;
    location /api/tasks/ {
        proxy_pass http://127.0.0.1:3032;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location /api/ {
        proxy_pass http://127.0.0.1:8022;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
    location / {
        proxy_pass http://127.0.0.1:3032;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
''')
    print('http bootstrap')
else:
    print('ssl cert present')
PY"""
    )
    run("nginx -t && systemctl reload nginx")
    run(
        "certbot --nginx -d office.demo.worldcashbox.ru --non-interactive --agree-tos "
        "-m admin@worldcashbox.ru --redirect"
    )
    run("curl -sI https://office.demo.worldcashbox.ru/ | head -n 15")
    run("curl -s https://office.demo.worldcashbox.ru/api/v1/auth/public-config")
    run("pm2 save")
    c.close()
    print("DONE")


if __name__ == "__main__":
    main()
