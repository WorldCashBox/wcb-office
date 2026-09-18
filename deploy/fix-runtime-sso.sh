#!/usr/bin/env bash
set -euo pipefail

pm2 delete wcb-office-api 2>/dev/null || true
cd /opt/wcb-office
PYTHONPATH=/opt/wcb-office/apps/api pm2 start /opt/wcb-office/.venv/bin/uvicorn \
  --name wcb-office-api --cwd /opt/wcb-office --interpreter none -- \
  app.main:app --host 0.0.0.0 --port 8011
sleep 2
docker exec billing-nginx curl -sS -m 3 http://172.19.0.1:8011/api/v1/health || true
echo
curl -sS https://office.worldcashbox.ru/api/v1/health || true
echo
curl -sS -o /dev/null -w "office_ui:%{http_code}\n" https://office.worldcashbox.ru/ || true
curl -sS -o /dev/null -w "tasks:%{http_code}\n" https://tasks.worldcashbox.ru/ || true

JWT=$(grep '^OFFICE_JWT_SECRET=' /opt/wcb-office/.env | cut -d= -f2-)
echo "Injecting OFFICE_JWT_SECRET into hub/tasks"

HUB_ENV=/opt/wcb-content-hub/.env
if [[ -f "$HUB_ENV" ]]; then
  if grep -q '^OFFICE_JWT_SECRET=' "$HUB_ENV"; then
    sed -i "s|^OFFICE_JWT_SECRET=.*|OFFICE_JWT_SECRET=${JWT}|" "$HUB_ENV"
  else
    echo "OFFICE_JWT_SECRET=${JWT}" >> "$HUB_ENV"
  fi
  if ! grep -q '^OFFICE_URL=' "$HUB_ENV"; then
    echo "OFFICE_URL=https://office.worldcashbox.ru" >> "$HUB_ENV"
  fi
  if ! grep -q '^ALLOW_LOCAL_LOGIN=' "$HUB_ENV"; then
    echo "ALLOW_LOCAL_LOGIN=true" >> "$HUB_ENV"
  fi
fi

TASKS_ENV=/var/www/tasks/.env
# Fallback during cutover
if [[ ! -f "$TASKS_ENV" && -f /var/www/kanban/.env ]]; then
  TASKS_ENV=/var/www/kanban/.env
fi
if [[ -f "$TASKS_ENV" ]]; then
  if grep -q '^OFFICE_JWT_SECRET=' "$TASKS_ENV"; then
    sed -i "s|^OFFICE_JWT_SECRET=.*|OFFICE_JWT_SECRET=${JWT}|" "$TASKS_ENV"
  else
    echo "OFFICE_JWT_SECRET=${JWT}" >> "$TASKS_ENV"
  fi
  if ! grep -q '^OFFICE_URL=' "$TASKS_ENV"; then
    echo "OFFICE_URL=https://office.worldcashbox.ru" >> "$TASKS_ENV"
  fi
fi

pm2 restart tasks || pm2 restart kanban || true
cd /opt/wcb-content-hub
docker compose restart api || true
pm2 save
echo DONE
