# Office deploy (ИИ VPS)

Host: `155.212.132.213` · `office.worldcashbox.ru`

## Checklist

1. DNS `office.worldcashbox.ru` → this host
2. Certbot for `office.worldcashbox.ru`
3. Nginx: patch with `deploy/nginx-office.conf`
4. Run API (prod often `:8011`) and web (`:3020`) via pm2/systemd
5. Production `.env`:
   - `COOKIE_DOMAIN=.worldcashbox.ru`
   - `COOKIE_SECURE=true`
   - `PUBLIC_URL=https://office.worldcashbox.ru`

Also: `deploy/server-deploy.sh`, `deploy/setup-domains-on-vps.sh`, `deploy/fix-runtime-sso.sh`.

## Tech maps · live Beget / Reg.ru (WCB)

Office API читает credentials **только на сервере** (не в браузер).

| Провайдер | Env | Default / что положить на VPS |
|-----------|-----|-------------------------------|
| Reg.ru | `REGRU_CREDENTIALS_PATH`, `REGRU_PROFILE=wcb` | Файл как `~/.secrets/regru/credentials.local.json` (профиль **wcb**). Whitelist IP VPS в [настройках API Reg.ru](https://www.reg.ru/user/account/#/settings/api/) для аккаунта WCB. |
| Beget | `BEGET_CREDENTIALS_PATH` | JSON с `cloud_vps.api_token` (как после `python tools/beget.py auth`). Не коммитить. |

После деплоя на карточке контрагента Beget / Reg.ru → «Обновить». Ошибка API показывается только в блоке Live, остальная техкарта работает.

Локально пути можно оставить пустыми — берутся дефолты из машины разработчика.
