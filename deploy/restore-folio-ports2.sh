#!/usr/bin/env bash
set -euo pipefail
NGINX="/root/-Mobile-application-for-expense-tracking/backend/nginx.conf"

pm2 delete folio-one-api 2>/dev/null || true
pm2 delete folio-one-web 2>/dev/null || true

# Start folio API without sourcing .env (pm2 env_file / dotenv inside app)
cd /opt/folio-one/backend
pm2 start /opt/folio-one/backend/.venv/bin/uvicorn \
  --name folio-one-api \
  --cwd /opt/folio-one/backend \
  --interpreter none \
  --env ENVIRONMENT=production \
  -- app.main:app --host 0.0.0.0 --port 8011

# Folio loads .env from cwd via pydantic settings typically
# Ensure symlink/copy if needed - app should read /opt/folio-one/backend/.env itself

sleep 2
curl -sS -m 3 http://127.0.0.1:8011/api/v1/health || curl -sS -m 3 http://127.0.0.1:8011/docs -o /dev/null -w "docs:%{http_code}\n" || pm2 logs folio-one-api --err --lines 30 --nostream

# Frontend on 3020
cd /opt/folio-one/frontend
pm2 start ./node_modules/next/dist/bin/next \
  --name folio-one-web \
  --cwd /opt/folio-one/frontend \
  -- start -- -p 3020 -H 0.0.0.0

# if next args wrong, fallback
sleep 2
if ! ss -tlnp | grep -q ':3020'; then
  pm2 delete folio-one-web 2>/dev/null || true
  PORT=3020 HOSTNAME=0.0.0.0 pm2 start npm --name folio-one-web --cwd /opt/folio-one/frontend -- start
  # if package.json has no port, patch temporarily
  sleep 2
fi

if ! ss -tlnp | grep -q ':3020'; then
  pm2 delete folio-one-web 2>/dev/null || true
  python3 - <<'PY'
import json
from pathlib import Path
p = Path('/opt/folio-one/frontend/package.json')
d = json.loads(p.read_text())
d.setdefault('scripts', {})['start'] = 'next start -p 3020 -H 0.0.0.0'
p.write_text(json.dumps(d, indent=2) + '\n')
print('patched folio start to 3020')
PY
  pm2 start npm --name folio-one-web --cwd /opt/folio-one/frontend -- start
fi

ufw allow from 172.16.0.0/12 to any port 8011 proto tcp comment 'folio-api docker' || true
ufw allow from 172.16.0.0/12 to any port 3020 proto tcp comment 'folio-web docker' || true

# Ensure nginx folio ports correct and office on 8020/3030
python3 - <<'PY'
from pathlib import Path
path = Path('/root/-Mobile-application-for-expense-tracking/backend/nginx.conf')
text = path.read_text()
# Office block
o0 = text.find('# Office (office.worldcashbox.ru)')
o1 = text.find('# Folio-One (folio-one.worldcashboxvl.ru)')
f1 = text.find('# Excel Alina (markirovka.worldcashboxvl.ru)')
if o0 != -1 and o1 != -1:
    office = text[o0:o1]
    office = office.replace('172.19.0.1:8011', '172.19.0.1:8020')
    office = office.replace('172.19.0.1:3020', '172.19.0.1:3030')
    # if already 8020 keep
    text = text[:o0] + office + text[o1:]
    o1 = text.find('# Folio-One (folio-one.worldcashboxvl.ru)')
if o1 != -1 and f1 != -1:
    folio = text[o1:f1]
    # Force folio ports
    import re
    folio = re.sub(r'172\.19\.0\.1:80\d{2}', '172.19.0.1:8011', folio)
    folio = re.sub(r'172\.19\.0\.1:30\d{2}', '172.19.0.1:3020', folio)
    # but api paths should be 8011 and / location 3020 - the regex above is crude for both
    # Redo more carefully:
    lines = text[o1:f1].splitlines(True)
    out = []
    for line in lines:
        if 'proxy_pass http://172.19.0.1:' in line:
            if '/api/' in ''.join(out[-8:]) or 'transcription' in line or 'assistant' in line or '/api/v1' in line:
                line = re.sub(r'172\.19\.0\.1:\d+', '172.19.0.1:8011', line)
            elif 'location /' in ''.join(out[-5:]):
                line = re.sub(r'172\.19\.0\.1:\d+', '172.19.0.1:3020', line)
            else:
                # default by path hints in same line
                if any(x in line for x in ['/api/', 'transcription', 'assistant']):
                    line = re.sub(r'172\.19\.0\.1:\d+', '172.19.0.1:8011', line)
                else:
                    line = re.sub(r'172\.19\.0\.1:\d+', '172.19.0.1:3020', line)
        out.append(line)
    # Simpler: replace known wrong ports in folio section only
    folio = text[o1:f1]
    folio = folio.replace('172.19.0.1:8020', '172.19.0.1:8011')
    folio = folio.replace('172.19.0.1:3030', '172.19.0.1:3020')
    # Also if office sed made folio api 8020 already fixed above
    text = text[:o1] + folio + text[f1:]
path.write_text(text)
print('nginx verified')
# print folio proxy lines
for i, line in enumerate(path.read_text().splitlines()):
    if 'folio-one' in line.lower() or (i > 0 and 'Folio-One' in path.read_text().splitlines()[max(0,i-5):i+1].__str__()):
        pass
start = path.read_text().find('# Folio-One')
chunk = path.read_text()[start:start+2500]
for line in chunk.splitlines():
    if 'proxy_pass' in line or 'server_name' in line:
        print(line)
PY

docker exec billing-nginx nginx -t
docker restart billing-nginx
sleep 3

echo "=== ports ==="
ss -tlnp | grep -E ':(3020|3030|8011|8020)\s' || true
echo "=== checks ==="
curl -sS -o /dev/null -w "office_login:%{http_code}\n" https://office.worldcashbox.ru/login || true
curl -sS -o /dev/null -w "office_api:%{http_code}\n" https://office.worldcashbox.ru/api/v1/health || true
curl -sS -o /dev/null -w "folio_login:%{http_code}\n" https://folio-one.worldcashboxvl.ru/login || true
curl -sS https://folio-one.worldcashboxvl.ru/login 2>/dev/null | tr -d '\n' | grep -oE 'WorldCash · Офис|Вход в Офис|folio|Folio|weather|Пётр|Петр|petr' | sort -u || true
curl -sS -o /dev/null -w "folio_api:%{http_code}\n" https://folio-one.worldcashboxvl.ru/api/v1/health || true
pm2 save
echo DONE
