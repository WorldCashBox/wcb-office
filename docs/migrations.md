# Office schema migrations (Alembic)

Единственный production lifecycle схемы — Alembic. `Base.metadata.create_all()` в API startup и seed **запрещён**.

## Команды

Из корня репо, `PYTHONPATH=apps/api`:

```bash
python scripts/migrations.py status            # empty / versioned / unversioned
python scripts/migrations.py check             # structural compare live DB ↔ models
python scripts/migrations.py bootstrap-schema  # one-time create_all if unversioned lag
python scripts/migrations.py stamp --confirm   # one-time, только при zero structural diff
python scripts/migrations.py upgrade           # alembic upgrade head (отказ на unversioned non-empty)
alembic upgrade head                   # то же, без guard на unversioned
alembic current
alembic history
```

DSN берётся из `DATABASE_URL` / `.env`. CLI печатает только `host` / `port` / `db`, без пароля.

## Fresh DB (local / new instance)

1. `docker compose up -d postgres` (или свой Postgres)
2. `alembic upgrade head` или `python scripts/migrations.py upgrade`
   (сейчас head = `0002_control_plane`: baseline + control-plane tables)
3. `python scripts/seed.py` (только данные)
4. `python scripts/backfill_control_plane.py` (org/membership/entitlements из legacy User.*)

## Existing unversioned DB (prod / demo bootstrap)

Нельзя просто вызвать `upgrade` — baseline пытается `CREATE TABLE` и упадёт на уже существующих таблицах.

1. **Backup** custom-format:
   ```bash
   pg_dump -Fc -f /var/backups/wcb_office_$(date +%Y%m%d).dump ...
   pg_restore --list /var/backups/wcb_office_….dump | head
   ```
2. Скопировать dump **off-host** (локальный файл на том же VPS не переживает потерю диска).
3. Проверить restore на disposable Postgres (отдельная БД / контейнер).
4. `python scripts/migrations.py check` — structural match. `modify_default` noise игнорируется.
5. Если check FAIL (например нет новой таблицы из моделей): `bootstrap-schema`, снова `check`.
6. `python scripts/migrations.py stamp --confirm` — пишет только `alembic_version`.
7. `python scripts/migrations.py upgrade` — no-op на head.
8. Дальше обычный deploy с `upgrade` до seed/restart.

При structural drift stamp abort без изменений. `upgrade` на unversioned non-empty — отказ.

## Deploy

`deploy/server-deploy.sh` и `deploy/server-deploy-demo.sh`:

1. `python scripts/migrations.py upgrade`
2. data-only seed
3. `python scripts/backfill_control_plane.py`
4. pm2 restart API

Если migration упала — старый pm2-процесс не перезапускается (upgrade идёт до `pm2 delete`).

## Rollback

- Slice 0 baseline не меняет существующие таблицы при stamp; откат кода безопасен.
- `alembic downgrade` на production **запрещён** без проверенного restore-плана.
- Для последующих revisions: rollback = предыдущий revision (если additive) или restore из off-host dump.
- Backup только на том же хосте ≠ защита от потери диска.

## CI

`.github/workflows/test.yml` поднимает disposable Postgres на loopback `:5435` / `wcb_office_test` и гоняет `tests/test_migrations.py`. Remote/prod DSN в тестах отклоняются guard’ом.

## Schema comparison and Desk tables

The Office models and Desk models use separate SQLAlchemy metadata objects. Migration
revision `0016_desk` creates the `desk_*` tables, while `scripts/migrations.py`
compares only the Office metadata. The schema check therefore ignores every Alembic
diff operation that belongs to a `desk_*` table (including indexes and constraints).
This is intentional: Desk schema changes must be delivered by Desk migrations, not
reported as drift by the Office checker. The regression coverage is in
`MigrationCliSafetyUnitTests.test_desk_schema_diffs_are_ignored_for_all_operations`.
