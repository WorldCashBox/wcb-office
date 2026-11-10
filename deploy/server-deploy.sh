#!/usr/bin/env bash
# Installs a prebuilt Office release on the production server (Timeweb).
# Called by .github/workflows/deploy.yml after the release tarball is uploaded.
# The web build happens in GitHub Actions, not here: npm/Google Fonts are unreliable from this server.
#
# First install (manual): create /opt/wcb-office/.env (mode 600) with random secrets, then run this script.
set -euo pipefail

APP="${APP_DIR:-/opt/wcb-office}"
RELEASE="${RELEASE_TARBALL:-/root/office-release.tgz}"
BACKUPS=/root/backups/office

cd "$APP"
[[ -f .env ]] || { echo ".env missing in $APP" >&2; exit 1; }
[[ -f "$RELEASE" ]] || { echo "release tarball $RELEASE missing" >&2; exit 1; }

set -a
# shellcheck disable=SC1091
. ./.env
set +a

echo "==> Database up"
docker compose up -d postgres
for _ in $(seq 1 30); do
  docker compose exec -T postgres pg_isready -U office -d wcb_office >/dev/null 2>&1 && break
  sleep 2
done

echo "==> Backup before change (same disk: protects from a bad release, not from losing the server)"
mkdir -p "$BACKUPS"
chmod 700 "$BACKUPS"
docker compose exec -T postgres pg_dump -U office -Fc wcb_office > "$BACKUPS/wcb_office-$(date +%Y%m%dT%H%M%S).dump"
find "$BACKUPS" -name '*.dump' -type f | sort | head -n -14 | xargs -r rm -f

echo "==> Unpack release"
tar -xzf "$RELEASE" --no-same-owner -C "$APP"

echo "==> Python dependencies"
[[ -d .venv ]] || python3 -m venv .venv
# shellcheck disable=SC1091
. .venv/bin/activate
pip install -q -r requirements.txt
export PYTHONPATH=apps/api

echo "==> Alembic upgrade"
python scripts/migrations.py upgrade
echo "==> Seed (data only)"
python scripts/seed.py
echo "==> Control-plane backfill"
python scripts/backfill_control_plane.py

echo "==> Web runtime dependencies"
(cd apps/web && npm ci --omit=dev --no-audit --no-fund)

echo "==> Restart"
pm2 describe wcb-office-api >/dev/null 2>&1 && pm2 delete wcb-office-api
pm2 start "$APP/.venv/bin/uvicorn" --name wcb-office-api --cwd "$APP" --interpreter none -- \
  app.main:app --host 127.0.0.1 --port 8020 --app-dir apps/api
pm2 describe wcb-office-web >/dev/null 2>&1 && pm2 delete wcb-office-web
pm2 start apps/web/node_modules/.bin/next --name wcb-office-web --cwd "$APP/apps/web" --interpreter none -- \
  start -p 3030 -H 127.0.0.1
pm2 save >/dev/null

echo "==> Health"
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8020/api/v1/health >/dev/null 2>&1 \
     && curl -fsS -o /dev/null http://127.0.0.1:3030/login; then
    echo "Office deployed: api :8020, web :3030"
    rm -f "$RELEASE"
    exit 0
  fi
  sleep 2
done
echo "Office did not become healthy; previous DB dump is in $BACKUPS" >&2
pm2 logs wcb-office-api --lines 30 --nostream >&2 || true
exit 1
