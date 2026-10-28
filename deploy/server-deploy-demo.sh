#!/usr/bin/env bash
# First-time / update deploy for office.demo on Hub VPS (155.212.132.213).
# Expects: code already at /opt/wcb-office-demo (rsync or git clone).
set -euo pipefail

APP="${APP_DIR:-/opt/wcb-office-demo}"
TASKS="${TASKS_DIR:-/opt/wcb-tasks-demo}"
cd "$APP"

# Create demo DB if missing (same Postgres docker as prod office on 5433).
# The role password is the prod Office one; it is never hardcoded.
PROD_ENV="${PROD_ENV_FILE:-/opt/wcb-office/.env}"
PGPW=$(sed -n 's#^DATABASE_URL=postgresql+asyncpg://office:\([^@]*\)@.*#\1#p' "$PROD_ENV" | head -1)
if [[ -z "$PGPW" ]]; then
  echo "Cannot read the Postgres password from $PROD_ENV" >&2
  exit 1
fi
PG_CID=$(docker ps --filter name=wcb-office-postgres --format '{{.ID}}' | head -1 || true)
if [[ -n "${PG_CID}" ]]; then
  docker exec -e PGPASSWORD="$PGPW" "$PG_CID" \
    psql -U office -d postgres -tc "SELECT 1 FROM pg_database WHERE datname='wcb_office_demo'" | grep -q 1 \
    || docker exec -e PGPASSWORD="$PGPW" "$PG_CID" \
      psql -U office -d postgres -c "CREATE DATABASE wcb_office_demo OWNER office;"
fi

if [[ ! -f .env ]]; then
  JWT=$(openssl rand -hex 32)
  ENC=$(python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")
  cat > .env <<EOF
APP_ENV=production
DEMO_MODE=true
SECRET_KEY=$(openssl rand -hex 32)
OFFICE_JWT_SECRET=${JWT}
ENCRYPTION_KEY=${ENC}
DATABASE_URL=postgresql+asyncpg://office:${PGPW}@127.0.0.1:5433/wcb_office_demo
COOKIE_DOMAIN=
COOKIE_SECURE=true
PUBLIC_URL=https://office.demo.worldcashbox.ru
ACCESS_TOKEN_EXPIRE_MINUTES=480
REFRESH_TOKEN_EXPIRE_DAYS=7
SEED_ADMIN_EMAIL=admin@demo.worldcashbox.ru
SEED_ADMIN_PASSWORD=$(openssl rand -hex 12)
TENANT_MODULES_PATH=tenants/demo/modules.yaml
CORS_ORIGINS=https://office.demo.worldcashbox.ru
FILES_UPLOAD_DIR=/var/lib/wcb-office-demo/uploads
TASKS_API_URL=http://127.0.0.1:3003
EOF
  chmod 600 .env
  echo "Wrote demo .env — store OFFICE_JWT_SECRET from the file (not printed)."
fi

mkdir -p /var/lib/wcb-office-demo/uploads
mkdir -p /var/lib/wcb-tasks-demo

python3 -m venv .venv
# shellcheck disable=SC1091
. .venv/bin/activate
pip install -q -r requirements.txt
export PYTHONPATH=apps/api

echo "==> Alembic upgrade (demo)"
python scripts/migrations.py upgrade

echo "==> Seed demo (data only)"
python scripts/seed_demo.py

echo "==> Control-plane backfill (demo)"
python scripts/backfill_control_plane.py

pm2 delete wcb-office-demo-api 2>/dev/null || true
# Bind 0.0.0.0 so billing-nginx (docker) can reach via 172.19.0.1
PYTHONPATH=apps/api pm2 start "$APP/.venv/bin/uvicorn" --name wcb-office-demo-api --cwd "$APP" --interpreter none \
  --env PYTHONPATH=apps/api \
  -- app.main:app --host 0.0.0.0 --port 8022

cd "$APP/apps/web"
# Demo web on 3032 (prod office uses 3030)
npm ci || npm install
# PM2 --env is ecosystem-name, NOT key=value — bake demo config into .env.local
cat > .env.local <<EOF
TASKS_API_URL=http://127.0.0.1:3003
NEXT_PUBLIC_DEMO_MODE=1
OFFICE_DEMO_MODE=1
OFFICE_API_URL=http://127.0.0.1:8022
EOF
# NEXT_PUBLIC_DEMO_MODE baked into middleware — must not use nextUrl hostname (127.0.0.1 behind nginx)
NEXT_PUBLIC_DEMO_MODE=1 OFFICE_DEMO_MODE=1 npm run build
pm2 delete wcb-office-demo-web 2>/dev/null || true
pm2 start "$APP/apps/web/node_modules/next/dist/bin/next" --name wcb-office-demo-web \
  --cwd "$APP/apps/web" --interpreter none \
  -- start -p 3032 -H 0.0.0.0

# Tasks demo (separate SQLite + JWT shared with demo office)
if [[ -d "$TASKS" ]]; then
  cd "$TASKS"
  JWT=$(grep '^OFFICE_JWT_SECRET=' "$APP/.env" | cut -d= -f2-)
  if [[ ! -f .env ]]; then
    cat > .env <<EOF
DATABASE_URL=/var/lib/wcb-tasks-demo/tasks.db
OFFICE_URL=https://office.demo.worldcashbox.ru
OFFICE_API_URL=https://office.demo.worldcashbox.ru
OFFICE_JWT_SECRET=${JWT}
PORT=3003
HOST=127.0.0.1
EOF
  else
    # keep JWT in sync
    if grep -q '^OFFICE_JWT_SECRET=' .env; then
      sed -i "s|^OFFICE_JWT_SECRET=.*|OFFICE_JWT_SECRET=${JWT}|" .env
    else
      echo "OFFICE_JWT_SECRET=${JWT}" >> .env
    fi
  fi
  npm ci || npm install
  # Demo board for Maria/Anna/Ivan — NEVER use working seed.ts (our real tasks)
  unset DATABASE_URL
  eval "$(
    cd "$APP" && PYTHONPATH=apps/api .venv/bin/python - <<'PY'
import asyncio
from sqlalchemy import text
from app.database import engine

want = [
    ("DEMO_USER_MARIA", "maria@demo.worldcashbox.ru"),
    ("DEMO_USER_ANNA", "anna@demo.worldcashbox.ru"),
    ("DEMO_USER_IVAN", "ivan@demo.worldcashbox.ru"),
]

async def main():
    async with engine.connect() as c:
        for env_name, email in want:
            r = (await c.execute(text("select id from users where email = :e"), {"e": email})).fetchone()
            if not r:
                raise SystemExit(f"missing {email}")
            print(f'export {env_name}="{r[0]}"')

asyncio.run(main())
PY
  )"
  export DATABASE_URL=/var/lib/wcb-tasks-demo/tasks.db
  rm -f "$DATABASE_URL" "${DATABASE_URL}-wal" "${DATABASE_URL}-shm" 2>/dev/null || true
  npm run db:push || true
  npm run db:seed-demo -- --reset
  npm run build
  pm2 delete wcb-tasks-demo 2>/dev/null || true
  pm2 start "$TASKS/node_modules/next/dist/bin/next" --name wcb-tasks-demo \
    --cwd "$TASKS" --interpreter none -- start -p 3003 -H 127.0.0.1
fi

pm2 save
echo "Demo Office up: api :8022 web :3032 tasks :3003"
