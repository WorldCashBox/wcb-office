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

## Tech maps · live Beget / Reg.ru / Wazzup (WCB)

Office API читает credentials **только на сервере** (не в браузер).

| Провайдер | Env | Default / что положить на VPS |
|-----------|-----|-------------------------------|
| Reg.ru | `REGRU_CREDENTIALS_PATH`, `REGRU_PROFILE=wcb` | Credentials файл. Whitelist IP: **`155.212.132.213`** в [API Reg.ru](https://www.reg.ru/user/account/#/settings/api/) (аккаунт WCB). |
| Beget | `BEGET_CREDENTIALS_PATH` | JSON с `cloud_vps.api_token` (после `python tools/beget.py auth`). |
| Wazzup | `WAZZUP_CREDENTIALS_PATH`, `WAZZUP_PROFILE=wcb` | `~/.secrets/wazzup/credentials.local.json`. Live: каналы. Биллинг/рефералки — кабинет партнёра. |

После деплоя на карточке контрагента → «Обновить». Ошибка API только в блоке Live.

Локально пути можно оставить пустыми — берутся дефолты с машины разработчика.
