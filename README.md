# WCB Office

Единый вход и оболочка модулей WorldCashBox (dogfood модульной платформы).

**Production:** https://office.worldcashbox.ru  
**Задачи:** https://office.worldcashbox.ru/tasks  
**Техкарты:** https://office.worldcashbox.ru/kb

Связность: проекты ↔ ресурсы ↔ контрагенты (роли `hosted_at` / `registered_at` / …). На карточках Beget и Reg.ru — live-инвентарь API (только WCB): баланс, тариф, VPS/домены, облачные сервисы Beget. Credentials: см. `deploy/README.md` и `.env.example`.

**Уведомления:** in-app колокольчик в шапке. При refresh Beget/Reg.ru — алерты (низкий баланс, квота, неоплаченные счета, домены ≤30 дней). Канал `web` сейчас; `telegram` заложен (позже → notify.letscore.tech).

**Аналитика:** https://office.worldcashbox.ru/analytics

**Рассылки:** https://office.worldcashbox.ru/mailings — списки CSV, кампании, SMTP (Mail.ru app-password / `MAIL_SMTP_*`).

**UI:** токены и базовые controls — пакет `@wcb/ui`. Канон: `internal/platform/ui`. В этом репо — snapshot `apps/web/vendor/wcb-ui` (после правок канона: `python scripts/sync_consumers.py` из папки ui). Feature CSS остаётся в `apps/web/src/app/globals.css`.

## Локально

```bash
# 1. Postgres
docker compose up -d postgres

# 2. Env
copy .env.example .env
# сгенерировать ENCRYPTION_KEY:
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

# 3. API
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
set PYTHONPATH=apps\api
# Schema via Alembic (не create_all); head includes 0002 control-plane tables
alembic upgrade head
python scripts\seed.py
uvicorn app.main:app --reload --port 8010 --app-dir apps\api

# 4. Web
cd apps\web
npm install
npm run dev
```

Существующая непустая БД без `alembic_version`: сначала backup, затем `python scripts/migrations.py check` и `stamp --confirm`. Подробности: [docs/migrations.md](docs/migrations.md).

- UI: http://localhost:3010  
- API: http://localhost:8010/docs  
- Login: `admin@worldcashbox.ru` / `changeme`

## Контракты

- [docs/migrations.md](docs/migrations.md) — Alembic: fresh DB, stamp existing, deploy, rollback
- [docs/auth-contract.md](docs/auth-contract.md) — JWT claims, cookies, проверка в Hub/Kanban
- [docs/sku-modules.md](docs/sku-modules.md) — sellable vs internal_only
- [docs/dogfood-tenant.md](docs/dogfood-tenant.md) — связь с modular CRM PRD
- [docs/adr/0001-sites-cms-product-boundaries.md](docs/adr/0001-sites-cms-product-boundaries.md) — границы Sites CMS, Content Hub, Site Chat и Office
- [docs/adr/0002-office-saas-product-model.md](docs/adr/0002-office-saas-product-model.md) — Office как SaaS: поставка, подписки, правило доработок
- [docs/sites-cms-source-of-truth.md](docs/sites-cms-source-of-truth.md) — владельцы данных, направления синхронизации и правила конфликтов
- [docs/sites-cms-prd.md](docs/sites-cms-prd.md) — продуктовые требования WCB Sites
- [docs/sites-cms-tech.md](docs/sites-cms-tech.md) — технический дизайн WCB Sites
- [docs/sites-cms-reference-sites-analysis.md](docs/sites-cms-reference-sites-analysis.md) — что берём из Digital, Evobox и Technostroy, а что исправляем
- [docs/sites-cms-worldcashbox-content-inventory.md](docs/sites-cms-worldcashbox-content-inventory.md) — инвентарь 38 публичных routes и migration batches
- [docs/sites-cms-worldcashbox-manifest-v0.md](docs/sites-cms-worldcashbox-manifest-v0.md) — границы редактируемого контента `worldcashbox@1`
- [docs/sites-cms-slice-01-implementation-brief.md](docs/sites-cms-slice-01-implementation-brief.md) — bounded brief первой реализации
- [docs/sites-cms-slice-02a-office-registry-brief.md](docs/sites-cms-slice-02a-office-registry-brief.md) — Office site registry и auth contract для `sites`

## Модули

`tenants/wcb/modules.yaml` — меню офиса. Клиентский шаблон: `tenants/_template/modules.yaml`.
