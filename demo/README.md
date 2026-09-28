# Office demo

**Production URL:** https://office.demo.worldcashbox.ru

Это **настоящий Office** (тот же фронт + API), отдельный инстанс с `DEMO_MODE=1`, своей БД и своим Tasks.

Статический Vite-макет (`demo/src`, localStorage) **устарел** — не использовать для показов.

## Аккаунты

Пароль для всех: `demo2026`

| Роль | Email |
|------|-------|
| Руководитель Мария | maria@demo.worldcashbox.ru |
| Менеджер Анна | anna@demo.worldcashbox.ru |
| Менеджер Иван | ivan@demo.worldcashbox.ru |

## Деплой

С машины разработки:

```bash
python internal/platform/office/demo/scripts/deploy_real_demo.py
python internal/platform/office/demo/scripts/add_demo_to_billing_nginx.py
```

На VPS (Hub `155.212.132.213`):

- `/opt/wcb-office-demo` — Office API `:8022` + Web `:3032` (bind `0.0.0.0`)
- `/opt/wcb-tasks-demo` — Tasks `:3003`
- БД: `wcb_office_demo` на Postgres `:5433`
- Edge: docker `billing-nginx` → `172.19.0.1:3032` / `:8022`
- UFW: `8022` и `3032` только с `172.16.0.0/12` (как у прод `8020`/`3030`)
- SSL: Let's Encrypt `office.demo.worldcashbox.ru`

На хосте system nginx **не** обслуживает этот домен — только `billing-nginx`.

## Код

- `DEMO_MODE` / `tenants/demo/modules.yaml` — только Задачи + Сделки
- Cookies: `wcb_demo_access` / `wcb_demo_refresh` (не `wcb_access`) — можно быть залогиненным в прод и демо одновременно
- Свой `OFFICE_JWT_SECRET`, БД `wcb_office_demo`, Tasks demo (`TASKS_API_URL` в `apps/web/.env.local` → `:3003`)
- `NEXT_PUBLIC_DEMO_MODE=1` — middleware не путает Host `127.0.0.1` за nginx с продом
- `scripts/seed_demo.py` — пользователи и сделки
- `tasks` `npm run db:seed-demo` — борд «Отдел продаж · демо» (не рабочий `db:seed`)
- модуль `/deals` — мини-CRM с правами «свои суммы»
- `deploy/server-deploy-demo.sh` — PM2 + seed на сервере
