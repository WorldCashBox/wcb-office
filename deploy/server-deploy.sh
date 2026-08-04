#!/usr/bin/env bash
set -euo pipefail
APP=/opt/wcb-office
cd "$APP"

# Generate secrets if missing
if [[ ! -f .env ]]; then
  JWT=$(openssl rand -hex 32)
  ENC=$(python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
  cat > .env <<EOF
APP_ENV=production
SECRET_KEY=$(openssl rand -hex 32)
OFFICE_JWT_SECRET=${JWT}
ENCRYPTION_KEY=${ENC}
DATABASE_URL=postgresql+asyncpg://office:office@127.0.0.1:5433/wcb_office
COOKIE_DOMAIN=.worldcashbox.ru
COOKIE_SECURE=true
PUBLIC_URL=https://office.worldcashbox.ru
ACCESS_TOKEN_EXPIRE_MINUTES=60
REFRESH_TOKEN_EXPIRE_DAYS=7
SEED_ADMIN_EMAIL=admin@worldcashbox.ru
SEED_ADMIN_PASSWORD=changeme
TENANT_MODULES_PATH=tenants/wcb/modules.yaml
CORS_ORIGINS=https://office.worldcashbox.ru,https://hub.worldcashbox.ru,https://kanban.worldcashbox.ru
# Optional after first deploy: sync Metrika token
#   python scripts/sync_yandex_token.py
EOF
  echo "Wrote .env — save OFFICE_JWT_SECRET for hub/kanban:"
  grep OFFICE_JWT_SECRET .env
fi

docker compose up -d postgres
sleep 3

python3 -m venv .venv
. .venv/bin/activate
pip install -q -r requirements.txt
export PYTHONPATH=apps/api
python scripts/seed.py

pm2 delete wcb-office-api 2>/dev/null || true
pm2 start /opt/wcb-office/.venv/bin/uvicorn --name wcb-office-api --cwd /opt/wcb-office --interpreter none -- \
  app.main:app --host 0.0.0.0 --port 8011

# Web (port 3020 — 3010 занят CRM)
cd apps/web
npm ci || npm install
npm run build
pm2 delete wcb-office-web 2>/dev/null || true
pm2 start npm --name wcb-office-web --cwd /opt/wcb-office/apps/web -- start
cd "$APP"
pm2 save
echo "Office deployed (api :8011, web :3020)"
