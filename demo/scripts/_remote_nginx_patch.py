#!/usr/bin/env python3
"""Patch billing-nginx.conf for office.demo (run on Hub VPS)."""
from pathlib import Path
import subprocess

path = Path("/root/-Mobile-application-for-expense-tracking/backend/nginx.conf")
text = path.read_text()
cert = Path("/etc/letsencrypt/live/office.demo.worldcashbox.ru/fullchain.pem")

http_proxy = """
    # Office DEMO (office.demo.worldcashbox.ru)
        server {
            listen 80;
            server_name office.demo.worldcashbox.ru;

            location /.well-known/acme-challenge/ {
                root /var/www/certbot;
            }

            location /api/tasks/ {
                proxy_pass http://172.19.0.1:3032;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
            }

            location /api/ {
                proxy_pass http://172.19.0.1:8022;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
            }

            location / {
                proxy_pass http://172.19.0.1:3032;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
                proxy_set_header Upgrade $http_upgrade;
                proxy_set_header Connection "upgrade";
            }
        }
"""

ssl_pair = """
    # Office DEMO (office.demo.worldcashbox.ru)
        server {
            listen 80;
            server_name office.demo.worldcashbox.ru;

            location /.well-known/acme-challenge/ {
                root /var/www/certbot;
            }

            location / {
                return 301 https://$host$request_uri;
            }
        }

        server {
            listen 443 ssl http2;
            server_name office.demo.worldcashbox.ru;

            ssl_certificate /etc/letsencrypt/live/office.demo.worldcashbox.ru/fullchain.pem;
            ssl_certificate_key /etc/letsencrypt/live/office.demo.worldcashbox.ru/privkey.pem;
            ssl_protocols TLSv1.2 TLSv1.3;
            ssl_ciphers HIGH:!aNULL:!MD5;
            ssl_prefer_server_ciphers on;

            client_max_body_size 20M;

            location /api/tasks/ {
                proxy_pass http://172.19.0.1:3032;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
                proxy_set_header Upgrade $http_upgrade;
                proxy_set_header Connection "upgrade";
            }

            location /api/ {
                proxy_pass http://172.19.0.1:8022;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
            }

            location / {
                proxy_pass http://172.19.0.1:3032;
                proxy_http_version 1.1;
                proxy_set_header Host $host;
                proxy_set_header X-Real-IP $remote_addr;
                proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
                proxy_set_header X-Forwarded-Proto $scheme;
                proxy_set_header Upgrade $http_upgrade;
                proxy_set_header Connection "upgrade";
            }
        }
"""


def remove_server_blocks_for(hostname: str, src: str) -> str:
    needle = f"server_name {hostname}"
    while needle in src:
        pos = src.find(needle)
        start = src.rfind("server {", 0, pos)
        line_start = src.rfind("\n", 0, start) + 1
        prefix = src[line_start:start]
        if "Office DEMO" in prefix or hostname.rstrip(";") in prefix:
            start = line_start
        if start < 0:
            break
        i = src.find("{", start)
        depth = 0
        end = None
        while i < len(src):
            if src[i] == "{":
                depth += 1
            elif src[i] == "}":
                depth -= 1
                if depth == 0:
                    end = i + 1
                    break
            i += 1
        if end is None:
            break
        while end < len(src) and src[end] in " \t\r\n":
            end += 1
        src = src[:start] + src[end:]
        print("removed demo server block")
    return src


text = remove_server_blocks_for("office.demo.worldcashbox.ru;", text)
block = ssl_pair if cert.exists() else http_proxy

chat_marker = "# WCB Site Chat"
if chat_marker in text:
    idx = text.find(chat_marker)
    text = text[:idx] + block + "\n\n    " + text[idx:]
else:
    text = text + "\n" + block + "\n"

path.write_text(text)
print("wrote nginx.conf, cert_exists=", cert.exists())

subprocess.check_call(["docker", "exec", "billing-nginx", "nginx", "-t"])
subprocess.check_call(["docker", "restart", "billing-nginx"])
print("billing-nginx restarted")
