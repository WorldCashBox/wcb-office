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
  PGPW=$(openssl rand -hex 24)
  JWT=$(openssl rand -hex 32)
  ENC=$(python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
  cat > .env <<EOF
APP_ENV=production
SECRET_KEY=$(openssl rand -hex 32)
OFFICE_JWT_SECRET=${JWT}
ENCRYPTION_KEY=${ENC}
POSTGRES_PASSWORD=${PGPW}
DATABASE_URL=postgresql+asyncpg://office:${PGPW}@127.0.0.1:5433/wcb_office
COOKIE_DOMAIN=.worldcashbox.ru
COOKIE_SECURE=true
PUBLIC_URL=https://office.worldcashbox.ru
ACCESS_TOKEN_EXPIRE_MINUTES=60
REFRESH_TOKEN_EXPIRE_DAYS=7
SEED_ADMIN_EMAIL=admin@worldcashbox.ru
SEED_ADMIN_PASSWORD=$(openssl rand -hex 12)
TENANT_MODULES_PATH=tenants/wcb/modules.yaml
CORS_ORIGINS=https://office.worldcashbox.ru,https://hub.worldcashbox.ru,https://tasks.worldcashbox.ru,https://chat.worldcashbox.ru
FILES_UPLOAD_DIR=/var/lib/wcb-office/uploads
EOF
  chmod 600 .env
  echo "Wrote .env — store OFFICE_JWT_SECRET and SEED_ADMIN_PASSWORD from the file (not printed)."
fi

# Durable upload dir for KB file blobs (outside git reset --hard)
UPLOAD_DIR="${FILES_UPLOAD_DIR:-/var/lib/wcb-office/uploads}"
mkdir -p "$UPLOAD_DIR"
if ! grep -q '^FILES_UPLOAD_DIR=' .env 2>/dev/null; then
  echo "FILES_UPLOAD_DIR=${UPLOAD_DIR}" >> .env
fi

docker compose up -d postgres
sleep 3

python3 -m venv .venv
# shellcheck disable=SC1091
. .venv/bin/activate
pip install -q -r requirements.txt
export PYTHONPATH=apps/api

# Schema via Alembic only. Refuses unversioned non-empty DB (stamp after backup first).
echo "==> Alembic upgrade"
python scripts/migrations.py upgrade

echo "==> Seed (data only)"
python scripts/seed.py

echo "==> Control-plane backfill"
python scripts/backfill_control_plane.py

# Restart API only after successful migration+seed so a failed migration keeps the old process.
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

# Bitrix partner-leads claimer (optional — needs credentials.local.json + storage_state)
BOT_DIR="$APP/bots/bitrix-partner-leads"
if [[ -f "$BOT_DIR/credentials.local.json" ]]; then
  echo "==> Partner-leads claimer"
  python3 -m venv "$BOT_DIR/.venv"
  # shellcheck disable=SC1091
  . "$BOT_DIR/.venv/bin/activate"
  pip install -q -r "$BOT_DIR/requirements.txt"
  python -m playwright install --with-deps chromium || python -m playwright install chromium
  deactivate || true
  cp "$BOT_DIR/wcb-bitrix-partner-claimer.service" /etc/systemd/system/wcb-bitrix-partner-claimer.service
  systemctl daemon-reload
  if [[ -f "$BOT_DIR/storage_state.local.json" ]]; then
    systemctl enable wcb-bitrix-partner-claimer
    systemctl restart wcb-bitrix-partner-claimer
    echo "Claimer restarted"
  else
    echo "Claimer: credentials ok, but no storage_state.local.json — run login_save.py then systemctl start wcb-bitrix-partner-claimer"
  fi
else
  echo "Claimer skipped (no $BOT_DIR/credentials.local.json)"
fi
