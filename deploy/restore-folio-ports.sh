#!/usr/bin/env bash
# Restore folio-one ports; move office off 3020/8011 onto 3030/8020.
set -euo pipefail

NGINX="/root/-Mobile-application-for-expense-tracking/backend/nginx.conf"

echo "=== 1. Move Office to 8020 / 3030 ==="
pm2 delete wcb-office-api 2>/dev/null || true
pm2 delete wcb-office-web 2>/dev/null || true

# package.json start port
python3 - <<'PY'
from pathlib import Path
import json
p = Path('/opt/wcb-office/apps/web/package.json')
d = json.loads(p.read_text())
d['scripts']['start'] = 'next start -p 3030 -H 0.0.0.0'
d['scripts']['dev'] = 'next dev -p 3030'
p.write_text(json.dumps(d, indent=2) + '\n')
print('package.json start -> 3030')
PY

cd /opt/wcb-office
export PYTHONPATH=/opt/wcb-office/apps/api
pm2 start /opt/wcb-office/.venv/bin/uvicorn --name wcb-office-api --cwd /opt/wcb-office --interpreter none -- \
  app.main:app --host 0.0.0.0 --port 8020

pm2 start npm --name wcb-office-web --cwd /opt/wcb-office/apps/web -- start

ufw allow from 172.16.0.0/12 to any port 8020 proto tcp comment 'office-api docker' || true
ufw allow from 172.16.0.0/12 to any port 3030 proto tcp comment 'office-web docker' || true

# nginx office ports
sed -i 's/172.19.0.1:8011/172.19.0.1:8020/g' "$NGINX"
# careful: only office block should change 3020->3030 for office, not folio
# folio needs to stay on 3020. Office block currently also says 3020.
python3 - <<'PY'
from pathlib import Path
path = Path('/root/-Mobile-application-for-expense-tracking/backend/nginx.conf')
text = path.read_text()
# Fix office HTTPS block only: between "# Office" and next "# Folio" / "# Excel" / default
start = text.find('# Office (office.worldcashbox.ru)')
if start == -1:
    raise SystemExit('office block not found')
# find end: next major comment section after office ssl block
end_markers = ['# Folio-One', '# Excel Alina', 'server {\n        listen 80 default_server']
end = len(text)
for m in end_markers:
    i = text.find(m, start + 10)
    if i != -1:
        end = min(end, i)
chunk = text[start:end]
chunk2 = chunk.replace('172.19.0.1:8011', '172.19.0.1:8020').replace('172.19.0.1:3020', '172.19.0.1:3030')
# also if previous sed already changed 8011->8020 globally, ok
text = text[:start] + chunk2 + text[end:]
# Ensure folio still points to 8011 and 3020
folio_start = text.find('# Folio-One (folio-one.worldcashboxvl.ru)')
if folio_start != -1:
    folio_end = text.find('# Excel Alina', folio_start)
    if folio_end == -1:
        folio_end = len(text)
    fchunk = text[folio_start:folio_end]
    # restore folio ports if corrupted
    fchunk = fchunk.replace('172.19.0.1:8020', '172.19.0.1:8011')
    fchunk = fchunk.replace('172.19.0.1:3030', '172.19.0.1:3020')
    text = text[:folio_start] + fchunk + text[folio_end:]
path.write_text(text)
print('nginx office->8020/3030, folio kept 8011/3020')
PY

echo "=== 2. Start Folio-One on 8011 / 3020 ==="
# backend
if [[ -x /opt/folio-one/backend/.venv/bin/uvicorn ]]; then
  UV=/opt/folio-one/backend/.venv/bin/uvicorn
elif [[ -x /opt/folio-one/.venv/bin/uvicorn ]]; then
  UV=/opt/folio-one/.venv/bin/uvicorn
else
  UV=$(ls /opt/folio-one/backend/.venv/bin/uvicorn 2>/dev/null || ls /opt/folio-one/**/uvicorn 2>/dev/null | head -1 || true)
fi

# detect frontend package start
if [[ -f /opt/folio-one/frontend/package.json ]]; then
  FE=/opt/folio-one/frontend
elif [[ -f /opt/folio-one/package.json ]]; then
  FE=/opt/folio-one
else
  FE=/opt/folio-one/frontend
fi

echo "frontend dir: $FE"
ls "$FE/package.json"

# ensure frontend starts on 3020
python3 - <<PY
from pathlib import Path
import json
p = Path('$FE/package.json')
d = json.loads(p.read_text())
start = d.get('scripts', {}).get('start', '')
print('current start:', start)
# Prefer explicit port in pm2 args rather than rewriting package.json permanently if already parameterized
PY

pm2 delete folio-one-api 2>/dev/null || true
pm2 delete folio-one-web 2>/dev/null || true
pm2 delete folio-api 2>/dev/null || true
pm2 delete folio-web 2>/dev/null || true

# Find how backend was run previously from leftover processes / scripts
grep -R "8011\|3020\|uvicorn\|folio" /opt/folio-one/scripts -n 2>/dev/null | head -40 || true
ls /opt/folio-one/backend/.venv/bin 2>/dev/null | head
ls /opt/folio-one/scripts 2>/dev/null | head

# Start backend
if [[ -x /opt/folio-one/backend/.venv/bin/uvicorn ]]; then
  cd /opt/folio-one/backend
  set -a
  [[ -f .env ]] && . ./.env
  [[ -f /opt/folio-one/backend/.env ]] && . /opt/folio-one/backend/.env
  set +a
  pm2 start /opt/folio-one/backend/.venv/bin/uvicorn --name folio-one-api --cwd /opt/folio-one/backend --interpreter none -- \
    app.main:app --host 0.0.0.0 --port 8011
else
  echo "WARN: folio backend venv not found"
  find /opt/folio-one -name uvicorn -type f 2>/dev/null | head
fi

# Start frontend
cd "$FE"
# if next start hardcoded other port, override via args
if grep -q '"start"' package.json; then
  pm2 start npm --name folio-one-web --cwd "$FE" -- start -- -p 3020 -H 0.0.0.0 \
    || pm2 start ./node_modules/next/dist/bin/next --name folio-one-web --cwd "$FE" -- start -p 3020 -H 0.0.0.0
fi

ufw allow from 172.16.0.0/12 to any port 8011 proto tcp comment 'folio-api docker' || true
ufw allow from 172.16.0.0/12 to any port 3020 proto tcp comment 'folio-web docker' || true

docker exec billing-nginx nginx -t
docker restart billing-nginx
sleep 3

echo "=== 3. Verify ==="
ss -tlnp | grep -E ':(3020|3030|8011|8020)\s' || true
curl -sS -o /dev/null -w "office:%{http_code}\n" https://office.worldcashbox.ru/login || true
curl -sS -o /dev/null -w "office_api:%{http_code}\n" https://office.worldcashbox.ru/api/v1/health || true
curl -sS https://folio-one.worldcashboxvl.ru/login 2>/dev/null | tr -d '\n' | grep -oE 'WorldCash|Офис|folio|Folio|weather|Вход' | sort -u || true
curl -sS -o /dev/null -w "folio:%{http_code}\n" https://folio-one.worldcashboxvl.ru/login || true
curl -sS -o /dev/null -w "folio_api:%{http_code}\n" https://folio-one.worldcashboxvl.ru/api/v1/health || true

pm2 save
echo DONE
