#!/usr/bin/env python3
"""Rsync Office (+ optional Tasks) to Hub VPS and run demo deploy."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import paramiko

HUB = "155.212.132.213"
KEY = Path(r"C:\Users\Dmitry\Dev\wcb\internal\platform\content-hub\deploy\keys\deploy_key")
OFFICE = Path(r"C:\Users\Dmitry\Dev\wcb\internal\platform\office")
TASKS = Path(r"C:\Users\Dmitry\Dev\wcb\internal\platform\tasks")
REMOTE_OFFICE = "/opt/wcb-office-demo"
REMOTE_TASKS = "/opt/wcb-tasks-demo"


def ssh() -> paramiko.SSHClient:
    key = paramiko.RSAKey.from_private_key_file(str(KEY))
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HUB, username="root", pkey=key, timeout=30, allow_agent=False, look_for_keys=False)
    return c


def run(c: paramiko.SSHClient, cmd: str, timeout: int = 600) -> None:
    print(">>", cmd[:200])
    stdin, stdout, stderr = c.exec_command(cmd, timeout=timeout)
    code = stdout.channel.recv_exit_status()
    out = stdout.read().decode("utf-8", errors="replace")
    err = stderr.read().decode("utf-8", errors="replace")
    sys.stdout.buffer.write((out[-4000:] + "\n").encode("utf-8", errors="replace"))
    if err.strip():
        sys.stdout.buffer.write(("ERR:\n" + err[-2000:] + "\n").encode("utf-8", errors="replace"))
    if code != 0:
        raise SystemExit(f"remote failed ({code}): {cmd}")


def rsync(local: Path, remote: str) -> None:
    # Use tar over ssh — no rsync dependency on Windows
    print(f"upload {local} -> {remote}")
    c = ssh()
    run(c, f"mkdir -p {remote}")
    c.close()

    excl = [
        "--exclude=node_modules",
        "--exclude=.next",
        "--exclude=.venv",
        "--exclude=dist",
        "--exclude=.git",
        "--exclude=data",
        "--exclude=demo/node_modules",
        "--exclude=demo/dist",
        "--exclude=*.pyc",
        "--exclude=__pycache__",
    ]
    # Prefer WSL/rsync if available; else tar pipe
    try:
        subprocess.check_call(
            [
                "rsync",
                "-az",
                "--delete",
                *excl,
                "-e",
                f"ssh -i {KEY} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new",
                f"{local}/",
                f"root@{HUB}:{remote}/",
            ]
        )
        return
    except (FileNotFoundError, subprocess.CalledProcessError):
        pass

    tar_cmd = [
        "tar",
        "-C",
        str(local),
        "-cf",
        "-",
        "--exclude=node_modules",
        "--exclude=.next",
        "--exclude=.venv",
        "--exclude=dist",
        "--exclude=.git",
        "--exclude=data",
        ".",
    ]
    key = paramiko.RSAKey.from_private_key_file(str(KEY))
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect(HUB, username="root", pkey=key, timeout=30, allow_agent=False, look_for_keys=False)
    run(c, f"rm -rf {remote}.new && mkdir -p {remote}.new")
    chan = c.get_transport().open_session()
    chan.exec_command(f"tar -C {remote}.new -xf -")
    proc = subprocess.Popen(tar_cmd, stdout=subprocess.PIPE)
    assert proc.stdout
    while True:
        chunk = proc.stdout.read(1024 * 256)
        if not chunk:
            break
        chan.sendall(chunk)
    chan.shutdown_write()
    while chan.recv_ready():
        print(chan.recv(4096).decode("utf-8", errors="replace"), end="")
    while chan.recv_stderr_ready():
        print(chan.recv_stderr(4096).decode("utf-8", errors="replace"), end="")
    code = chan.recv_exit_status()
    proc.wait()
    if code != 0:
        raise SystemExit(f"remote tar extract failed: {code}")
    run(
        c,
        f"rsync -a --delete --exclude .env --exclude .venv --exclude node_modules --exclude .next "
        f"{remote}.new/ {remote}/ && rm -rf {remote}.new",
    )
    c.close()


def main() -> None:
    rsync(OFFICE, REMOTE_OFFICE)
    rsync(TASKS, REMOTE_TASKS)

    c = ssh()
    run(c, f"chmod +x {REMOTE_OFFICE}/deploy/server-deploy-demo.sh")
    run(c, f"bash {REMOTE_OFFICE}/deploy/server-deploy-demo.sh", timeout=1800)

    # nginx + cert
    run(
        c,
        f"cp {REMOTE_OFFICE}/deploy/nginx-office-demo.conf "
        f"/etc/nginx/sites-available/office.demo.worldcashbox.ru",
    )
    run(
        c,
        "ln -sfn /etc/nginx/sites-available/office.demo.worldcashbox.ru "
        "/etc/nginx/sites-enabled/office.demo.worldcashbox.ru",
    )
    # bootstrap HTTP-only until cert exists
    run(
        c,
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
    print('wrote HTTP bootstrap nginx')
else:
    print('cert exists, keep ssl conf as copied')
PY""",
    )
    run(c, "nginx -t && systemctl reload nginx")
    run(
        c,
        "certbot --nginx -d office.demo.worldcashbox.ru --non-interactive --agree-tos "
        "-m admin@worldcashbox.ru --redirect || true",
    )
    run(c, "curl -sI -H 'Host: office.demo.worldcashbox.ru' http://127.0.0.1/ | head -n 15")
    c.close()
    print("DONE")


if __name__ == "__main__":
    main()
