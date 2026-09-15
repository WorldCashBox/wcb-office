# Cursor brief: WCB Sites — Slice 01 foundation

- Статус: Ready for delegation after owner approval
- Дата: 2026-09-15
- Цель: создать изолированный фундамент `WCB Sites` и доказать безопасный revision flow на одном content type

## Передача контекста

Прочитать, но не редактировать:

1. `internal/platform/office/docs/adr/0001-sites-cms-product-boundaries.md`
2. `internal/platform/office/docs/sites-cms-source-of-truth.md`
3. `internal/platform/office/docs/sites-cms-prd.md`
4. `internal/platform/office/docs/sites-cms-tech.md`
5. `internal/platform/office/docs/sites-cms-reference-sites-analysis.md`
6. `internal/platform/office/docs/sites-cms-worldcashbox-manifest-v0.md`
7. `internal/platform/office/docs/auth-contract.md`

Не трактовать соседние сайты как библиотеки или шаблоны для копирования. Они read-only evidence.

## Write allowlist

Только новая папка:

```text
internal/platform/sites/**
```

Не менять Office, `worldcashbox`, Content Hub, UI canon, `.worldcash/projects.json`, deploy files и любые соседние репозитории. Если без этого задача не выполняется — остановиться и описать минимально необходимое изменение.

Не создавать remote repository, не публиковать, не деплоить и не добавлять production credentials в рамках Slice 01.

## Результат slice

Локально запускаемый modular monolith foundation:

- FastAPI + SQLAlchemy 2 + Alembic;
- PostgreSQL как поддерживаемая canonical DB, без SQLite fallback в production path;
- модели `SiteRef`, `ContentType`, `Entry`, immutable `Revision`, `AuditEvent`;
- fail-closed Office JWT verification для `aud=sites`, `type=access`, `org_id`, `modules contains sites`;
- tenant-scoped repository/service methods;
- manifest loader и server-side JSON Schema validation;
- seed для `worldcashbox` и `site_settings@1`;
- API для чтения entry и создания новой revision с optimistic concurrency;
- минимальная web-страница, которая показывает `site_settings`, позволяет изменить разрешённые текстовые поля и явно обрабатывает loading/empty/error/conflict/saved states;
- tests и README с точными командами запуска.

Это ещё не production CMS. Slice доказывает границы tenant/auth/schema/revision через один end-to-end flow.

## Обязательный API scope

```text
GET  /api/v1/sites
GET  /api/v1/sites/worldcashbox/content-types
GET  /api/v1/sites/worldcashbox/entries/site-settings
POST /api/v1/sites/worldcashbox/entries/site-settings/revisions
GET  /api/v1/sites/worldcashbox/audit
GET  /health/live
GET  /health/ready
```

`POST revision` принимает `base_revision_id` и полный schema-valid payload. Если head изменился, вернуть `409 revision_conflict` с expected/actual revision ids и request id. Существующая revision никогда не обновляется.

Не добавлять approve/publish/release/media/ERP endpoints «на будущее». Они входят в следующие slices после review foundation.

## `site_settings@1` в этом slice

Реализовать только:

```text
brand_name
phone.e164
phone.display
email
address.region
address.locality
address.street
address.office
footer.contact_copy
```

Не добавлять произвольные key/value fields. `site_key`, domain/origin и route не редактируются.

## Security и tenancy

- JWT signature/algorithm, issuer и audience берутся из явной config; missing config делает readiness false и защищённые routes недоступными.
- Reject: expired token, wrong signature/issuer/audience/type, empty `sub`, empty `org_id`, отсутствующий или пустой `modules`, отсутствие `sites`.
- Каждый ORM query для tenant data включает `org_id`; lookup только по UUID запрещён.
- Seed/dev token не должен существовать в production code path.
- Audit хранит actor/action/entity/result/request id и безопасные metadata, но не token и не полный payload.
- CORS/cookie настройки не должны использовать wildcard credentials.

## Миграции и данные

- Первая Alembic migration создаёт только таблицы Slice 01 и необходимые constraints/indexes.
- У `ContentType` уникальны `(org_id, site_id, key, schema_version)`.
- У active `Entry` уникальны `(org_id, site_id, content_type_id, entry_key)`.
- У `Revision` уникальны `(org_id, entry_id, number)`; payload checksum обязателен.
- Создание revision и audit event выполняется в одной DB transaction.
- Seed повторяем и не создаёт дубли.

## Минимальный web flow

Одна route/page без попытки строить всю IA:

1. загрузить доступные sites;
2. открыть `worldcashbox / site_settings`;
3. показать current revision;
4. валидировать и сохранить новую revision;
5. показать field errors или 409 conflict без потери введённых значений.

Использовать локальный snapshot `@wcb/ui` только если он уже может быть подключён внутри allowlist без изменения канона. Иначе сделать семантически корректный минимальный UI и зафиксировать UI package integration как follow-up; не копировать vendor package самовольно.

## Тесты

Обязательны автоматические проверки:

- все перечисленные invalid JWT cases возвращают deny;
- пользователь tenant A не читает и не изменяет Site/Entry tenant B, включая запрос по известному UUID;
- schema validation отклоняет missing/unknown/invalid fields;
- создание revision не меняет старую revision;
- stale `base_revision_id` возвращает 409 и не создаёт revision/audit success;
- успешная revision и audit event атомарны;
- seed идемпотентен;
- readiness различает live process и отсутствие DB/auth config;
- web lint/typecheck/build;
- API unit/integration tests на чистой PostgreSQL test database.

Не подменять PostgreSQL integration tests SQLite.

## Non-goals

- receiver, preview на реальном сайте, release/outbox/worker/rollback;
- S3/media upload;
- promotions, pages, catalog, СБИС, Hub, Chat;
- миграция legacy JSON;
- изменение `worldcashbox.ru`;
- production deploy/CI secrets/remote repository;
- page builder, section reorder и generic arbitrary JSON editor;
- полный визуальный дизайн CMS.

## Stop conditions

Остановиться без обходного решения, если:

- `internal/platform/sites` уже содержит неизвестную работу;
- auth contract противоречит brief или не даёт проверяемых claims;
- требуется запись вне allowlist;
- PostgreSQL/Docker недоступен и integration tests невозможно честно выполнить;
- установка зависимостей требует неизвестного package source/credential;
- обнаружен секрет или production data, которые пришлось бы копировать в repo/test fixture;
- для UI пришлось бы угадывать новый design system contract.

## Definition of Done

- Все изменения находятся в allowlist.
- Миграции поднимаются с нуля на PostgreSQL и проходят downgrade/upgrade smoke.
- API и web проверки зелёные; приведены точные команды и результаты.
- Приведён `git diff --check`.
- В отчёте перечислены созданные файлы, schema/API decisions и сознательно оставленные follow-ups.
- Нет заявлений о preview/publish/production readiness: они не входят в Slice 01.
- Код не закоммичен и не отправлен в remote без отдельного указания владельца.
