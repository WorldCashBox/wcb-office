#!/usr/bin/env python3
"""Point office.demo.worldcashbox.ru A record to Hub VPS 155.212.132.213."""
from __future__ import annotations

import json
import urllib.parse
import urllib.request

import paramiko

HUB_KEY = r"C:\Users\Dmitry\Dev\wcb\internal\platform\content-hub\deploy\keys\deploy_key"
SITE_KEY = r"C:\Users\Dmitry\Dev\wcb\internal\sites\digital\deploy\keys\deploy_key"

REMOTE = r'''
import json, urllib.parse, urllib.request
from pathlib import Path

raw = json.loads(Path("/opt/wcb-office/secrets/regru/credentials.local.json").read_text(encoding="utf-8"))
profiles = raw.get("profiles") or raw
profile = profiles.get("wcb") or next(iter(profiles.values()))
username = profile.get("username") or profile.get("login")
password = profile.get("password")

def call(cmd, payload):
    data = urllib.parse.urlencode({
        "username": username,
        "password": password,
        "input_format": "json",
        "input_data": json.dumps(payload, ensure_ascii=False),
        "output_content_type": "plain",
    }).encode("utf-8")
    req = urllib.request.Request(f"https://api.reg.ru/api/regru2/{cmd}", data=data, method="POST")
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))

rr = call("zone/get_resource_records", {"domains": [{"dname": "worldcashbox.ru"}]})
recs = (((rr.get("answer") or {}).get("domains") or [{}])[0].get("rrs") or [])
office_demo = [r for r in recs if r.get("subname") == "office.demo" and r.get("rectype") == "A"]
print("CURRENT", json.dumps(office_demo, ensure_ascii=False))
for r in office_demo:
    rid = r.get("record_id") or r.get("id")
    if rid is not None:
        print("REMOVE", call("zone/remove_record", {
            "domains": [{"dname": "worldcashbox.ru"}],
            "record_id": rid,
        }))
print("ADD", call("zone/add_alias", {
    "domains": [{"dname": "worldcashbox.ru"}],
    "subdomain": "office.demo",
    "ipaddr": "155.212.132.213",
}))
'''


def main() -> None:
    key = paramiko.RSAKey.from_private_key_file(HUB_KEY)
    c = paramiko.SSHClient()
    c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c.connect("155.212.132.213", username="root", pkey=key, timeout=20, allow_agent=False, look_for_keys=False)
    sftp = c.open_sftp()
    with sftp.file("/tmp/move_office_demo_dns.py", "w") as f:
        f.write(REMOTE)
    sftp.close()
    stdin, stdout, stderr = c.exec_command("python3 /tmp/move_office_demo_dns.py; rm -f /tmp/move_office_demo_dns.py")
    print(stdout.read().decode("utf-8", errors="replace"))
    print(stderr.read().decode("utf-8", errors="replace"))
    c.close()

    # Disable old static demo nginx on sites VPS
    sk = paramiko.Ed25519Key.from_private_key_file(SITE_KEY)
    c2 = paramiko.SSHClient()
    c2.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    c2.connect("45.11.92.217", username="root", pkey=sk, timeout=20, allow_agent=False, look_for_keys=False)
    cmd = (
        "rm -f /etc/nginx/sites-enabled/office.demo.worldcashbox.ru; "
        "nginx -t && systemctl reload nginx; "
        "echo disabled_static_demo"
    )
    stdin, stdout, stderr = c2.exec_command(cmd)
    print(stdout.read().decode("utf-8", errors="replace"))
    print(stderr.read().decode("utf-8", errors="replace"))
    c2.close()


if __name__ == "__main__":
    main()
