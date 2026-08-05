#!/usr/bin/env bash
set -euo pipefail
APP="${APP_DIR:-/opt/wcb-office}"
cd "$APP"

export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -i /root/.ssh/github_office -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new}"

if [[ -d .git ]]; then
  echo "==> Pull latest"
  git fetch origin main
  git reset --hard origin/main
fi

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
SEED_ADMIN_PASSWORD=$(openssl rand -hex 12)
TENANT_MODULES_PATH=tenants/wcb/modules.yaml
CORS_ORIGINS=https://office.worldcashbox.ru,https://hub.worldcashbox.ru,https://kanban.worldcashbox.ru
EOF
  echo "Wrote .env — save OFFICE_JWT_SECRET for hub/kanban:"
  grep OFFICE_JWT_SECRET .env
  echo "Initial admin password (change after first login):"
  grep SEED_ADMIN_PASSWORD .env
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
  app.main:app --host 0.0.0.0 --port 8020

# Web (port 3030 — 3010 CRM, 3011 excel-alina, 3020 folio-one)
cd apps/web
npm ci || npm install
npm run build
pm2 delete wcb-office-web 2>/dev/null || true
pm2 start npm --name wcb-office-web --cwd /opt/wcb-office/apps/web -- start
cd "$APP"
pm2 save
echo "Office deployed (api :8020, web :3030) @ $(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
