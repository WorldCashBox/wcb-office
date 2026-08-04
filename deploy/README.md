#!/usr/bin/env bash
# First-time / update deploy hints for office on ИИ VPS (155.212.132.213)
set -euo pipefail
echo "1. Ensure DNS office.worldcashbox.ru → this host"
echo "2. certbot for office.worldcashbox.ru"
echo "3. Patch billing-nginx with deploy/nginx-office.conf"
echo "4. Run API on :8010, web on :3010 (pm2/systemd)"
echo "5. Production .env: COOKIE_DOMAIN=.worldcashbox.ru COOKIE_SECURE=true PUBLIC_URL=https://office.worldcashbox.ru"
