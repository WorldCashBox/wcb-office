# Office deploy (ИИ VPS)

Host: `155.212.132.213` · `office.worldcashbox.ru`

## Автодеплой (по умолчанию для ship)

Push в `main` → GitHub Actions → SSH → `deploy/server-deploy.sh`  
(git fetch/reset + venv/pip + **alembic upgrade** + seed + pm2 api/web).

Политика хаба: `.worldcash/deploy-policy.json` — **ship** (готовая задача → main) vs **park** (уборка/WIP → `wip/…`, не main).

Перед первым деплоем с Alembic на уже живой БД: backup → `scripts/migrations.py check` → `stamp --confirm`. См. [docs/migrations.md](../docs/migrations.md).

Секреты репо `WorldCashBox/wcb-office`: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`.

На VPS для `git pull`: `/root/.ssh/github_office` (deploy key read-only на репо).

Opt-out ship: «без деплоя» / «не пушить».

## Ручной fallback

```bash
ssh -F "…/internal/platform/content-hub/deploy/ssh-config" wcb-hub
bash /opt/wcb-office/deploy/server-deploy.sh
```

## Checklist (первый раз)

1. DNS `office.worldcashbox.ru` → this host
2. Certbot for `office.worldcashbox.ru`
3. Nginx: patch with `deploy/nginx-office.conf`
4. `.env` + `secrets/` на сервере (не в git)
5. Deploy key `github_office` + GHA secrets

## Tech maps · live Beget / Reg.ru / Wazzup (WCB)

| Провайдер | Env | Default / что положить на VPS |
|-----------|-----|-------------------------------|
| Reg.ru | `REGRU_CREDENTIALS_PATH`, `REGRU_PROFILE=wcb` | Whitelist IP: **`155.212.132.213`** |
| Beget | `BEGET_CREDENTIALS_PATH` | JSON с `cloud_vps.api_token` |
| Wazzup | `WAZZUP_CREDENTIALS_PATH`, `WAZZUP_PROFILE=wcb` | Live: каналы |
| СБИС | `secrets/saby/credentials.local.json` | Seed Access (логин CRM); example в `secrets/saby/` |
| Mail.ru (рассылки / identity) | `MAIL_SMTP_*` + `MAIL_FROM_EMAIL` (или `secrets/mailru/credentials.local.json`) | Сейчас: `worldcashbox24@mail.ru` (профиль `office`). **Долг:** заменить на нормальный продуктовый ящик — `.worldcash/AGENTS.md` |

Seed (`scripts/seed.py`) при деплое подтягивает логины/пароли Beget · Reg.ru · СБИС · Wazzup (кабинет) из `secrets/*` в зашифрованный Access.
Схема БД — только через Alembic (`alembic upgrade head` / `scripts/migrations.py`). Seed и API startup больше не вызывают `create_all` / ручные `ALTER`.

## Финансы · дневной лог

Ночной сбор: GitHub Actions `finance-day-log.yml` → `POST /api/v1/finance/cron/day-log`.

1. Сгенерировать секрет и прописать **одинаково**:
   - на VPS в `/opt/wcb-office/.env`: `FINANCE_CRON_SECRET=…`
   - в GitHub secrets репо `wcb-office`: `FINANCE_CRON_SECRET`
2. Перезапустить API: `pm2 restart wcb-office-api --update-env`
3. Без секрета cron вернёт 503; ручной «Обновить» на `/finance` всё равно пишет день.

## Identity · lifecycle + public signup

Ночная очистка: GitHub Actions `identity-lifecycle.yml` → `POST /api/v1/auth/cron/lifecycle`.

1. Сгенерировать секрет и прописать **одинаково**:
   - на VPS в `/opt/wcb-office/.env`: `AUTH_CRON_SECRET=…`
   - в GitHub secrets репо `wcb-office`: `AUTH_CRON_SECRET`
2. `pm2 restart wcb-office-api --update-env`
3. Публичный signup: после SMTP smoke и default offering выставить на VPS `AUTH_SIGNUP_ENABLED=true` и снова restart API. Rollback: `false` + restart.

Ops snapshot (WCB admin): `GET /api/v1/platform/identity-ops`.

## Файлы (KB + Kanban)

Blobs лежат вне git tree: `FILES_UPLOAD_DIR` (прод default `/var/lib/wcb-office/uploads`).
`server-deploy.sh` создаёт каталог и дописывает переменную в `.env`, если её ещё нет.
Лимит API: 15 МБ; nginx `client_max_body_size 20M`.

Entity types: `project` | `resource` | `counterparty` | `task_card` (для карточек задач — только UUID-формат, без FK; legacy `kanban_card` принимается на чтение).
Module gate: `knowledge` **или** `board`.
`POST /api/v1/files/{id}/links` — привязать уже загруженный blob к другой сущности без повторной загрузки.
`GET /api/v1/files/catalog/projects|resources` — короткий список для пикера в Задачах.

Также: `deploy/setup-domains-on-vps.sh`, `deploy/fix-runtime-sso.sh`.
