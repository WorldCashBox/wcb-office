#!/usr/bin/env bash
# Run on ИИ VPS as root. Adds kanban.worldcashbox.ru + office.worldcashbox.ru TLS and redirects.
set -euo pipefail

NGINX="/root/-Mobile-application-for-expense-tracking/backend/nginx.conf"
CERTBOT_ROOT="/var/www/certbot"
mkdir -p "$CERTBOT_ROOT"

python3 - <<'PY'
from pathlib import Path

path = Path("/root/-Mobile-application-for-expense-tracking/backend/nginx.conf")
text = path.read_text()

http_kanban = '''
# Kanban (kanban.worldcashbox.ru)
    server {
        listen 80;
        server_name kanban.worldcashbox.ru;

        location /.well-known/acme-challenge/ {
            root /var/www/certbot;
        }

        location / {
            return 301 https://$host$request_uri;
        }
    }
'''

http_office = '''
# Office (office.worldcashbox.ru)
    server {
        listen 80;
        server_name office.worldcashbox.ru;

        location /.well-known/acme-challenge/ {
            root /var/www/certbot;
        }

        location / {
            return 301 https://$host$request_uri;
        }
    }
'''

if "server_name kanban.worldcashbox.ru" not in text:
    text = text.replace(
        "# Kanban (kanban.worldcashboxvl.ru)",
        http_kanban + "\n    # Kanban legacy (kanban.worldcashboxvl.ru)",
        1,
    )

if "server_name office.worldcashbox.ru;" not in text:
    # insert before catch-all server_name _
    marker = "        server_name _;"
    idx = text.find(marker)
    if idx == -1:
        text += "\n" + http_office + "\n"
    else:
        # find start of that server block
        start = text.rfind("server {", 0, idx)
        text = text[:start] + http_office + "\n    " + text[start:]

path.write_text(text)
print("HTTP blocks ensured")
PY

docker exec billing-nginx nginx -t
docker restart billing-nginx
sleep 2

certbot certonly --webroot -w "$CERTBOT_ROOT" \
  -d kanban.worldcashbox.ru \
  --non-interactive --agree-tos --email admin@worldcashbox.ru || true

certbot certonly --webroot -w "$CERTBOT_ROOT" \
  -d office.worldcashbox.ru \
  --non-interactive --agree-tos --email admin@worldcashbox.ru || true

python3 - <<'PY'
from pathlib import Path

path = Path("/root/-Mobile-application-for-expense-tracking/backend/nginx.conf")
text = path.read_text()

ssl_kanban = '''
    server {
        listen 443 ssl http2;
        server_name kanban.worldcashbox.ru;

        ssl_certificate /etc/letsencrypt/live/kanban.worldcashbox.ru/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/kanban.worldcashbox.ru/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_ciphers HIGH:!aNULL:!MD5;
        ssl_prefer_server_ciphers on;

        location / {
            proxy_pass http://172.19.0.1:3001;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
        }
    }
'''

ssl_office = '''
    server {
        listen 443 ssl http2;
        server_name office.worldcashbox.ru;

        ssl_certificate /etc/letsencrypt/live/office.worldcashbox.ru/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/office.worldcashbox.ru/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_ciphers HIGH:!aNULL:!MD5;
        ssl_prefer_server_ciphers on;

        location /api/ {
            proxy_pass http://172.19.0.1:8010;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        location / {
            proxy_pass http://172.19.0.1:3010;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
        }
    }
'''

if "listen 443 ssl http2;\n        server_name kanban.worldcashbox.ru" not in text and "server_name kanban.worldcashbox.ru;\n\n        ssl_certificate" not in text:
    if "server_name kanban.worldcashbox.ru" in text and "/etc/letsencrypt/live/kanban.worldcashbox.ru" not in text:
        # insert SSL after HTTP block for new kanban
        anchor = "server_name kanban.worldcashbox.ru;"
        # find end of that HTTP server — naive: after first occurrence add SSL before legacy
        pos = text.find("# Kanban legacy")
        if pos == -1:
            pos = text.find("server_name kanban.worldcashboxvl.ru;")
            pos = text.rfind("server {", 0, pos)
        if pos != -1:
            text = text[:pos] + ssl_kanban + "\n" + text[pos:]

if "/etc/letsencrypt/live/office.worldcashbox.ru" not in text:
    pos = text.find("server_name _;")
    if pos != -1:
        start = text.rfind("server {", 0, pos)
        text = text[:start] + ssl_office + "\n    " + text[start:]
    else:
        text += "\n" + ssl_office + "\n"

# Legacy HTTPS → new domain
old = '''    server {
        listen 443 ssl http2;
        server_name kanban.worldcashboxvl.ru;

        ssl_certificate /etc/letsencrypt/live/kanban.worldcashboxvl.ru/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/kanban.worldcashboxvl.ru/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_ciphers HIGH:!aNULL:!MD5;
        ssl_prefer_server_ciphers on;

        location / {
            proxy_pass http://172.19.0.1:3001;
            proxy_http_version 1.1;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
        }
    }'''

new = '''    server {
        listen 443 ssl http2;
        server_name kanban.worldcashboxvl.ru;

        ssl_certificate /etc/letsencrypt/live/kanban.worldcashboxvl.ru/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/kanban.worldcashboxvl.ru/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_ciphers HIGH:!aNULL:!MD5;
        ssl_prefer_server_ciphers on;

        location / {
            return 301 https://kanban.worldcashbox.ru$request_uri;
        }
    }'''

if "return 301 https://kanban.worldcashbox.ru" not in text and old in text:
    text = text.replace(old, new, 1)

# HTTP legacy redirect host
if "server_name kanban.worldcashboxvl.ru;" in text and "return 301 https://kanban.worldcashbox.ru$request_uri;" not in text.split("server_name kanban.worldcashboxvl.ru;")[1][:500]:
    text = text.replace(
        """        server_name kanban.worldcashboxvl.ru;

        location /.well-known/acme-challenge/ {
            root /var/www/certbot;
        }

        location / {
            return 301 https://$host$request_uri;
        }""",
        """        server_name kanban.worldcashboxvl.ru;

        location /.well-known/acme-challenge/ {
            root /var/www/certbot;
        }

        location / {
            return 301 https://kanban.worldcashbox.ru$request_uri;
        }""",
        1,
    )

path.write_text(text)
print("SSL blocks / redirects updated")
PY

docker exec billing-nginx nginx -t
docker restart billing-nginx
echo "DONE"
ls /etc/letsencrypt/live | grep -E 'kanban|office' || true
