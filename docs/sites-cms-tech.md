# Technical Design: WCB Sites CMS

> Status: DRAFT v0.2
>
> Date: 2026-09-15
>
> Product requirements: [sites-cms-prd.md](sites-cms-prd.md)
>
> Architecture: [ADR-0001](adr/0001-sites-cms-product-boundaries.md)

## 1. Selected architecture

Отдельный modular monolith `wcb-sites`:

- `apps/api`: Python 3.12, FastAPI, SQLAlchemy 2, Alembic;
- `apps/web`: Next.js, TypeScript, snapshot `@wcb/ui`;
- PostgreSQL: canonical state;
- Redis: queue coordination/cache, не источник истины;
- worker: publish, reconciliation, import и media jobs;
- managed Beget S3 для первой production-инсталляции через provider-neutral adapter;
- отдельный site adapter package/contract.

```mermaid
flowchart LR
    Browser --> Web[Next.js web]
    Web --> API[FastAPI API]
    API --> DB[(PostgreSQL)]
    API --> Outbox[(transactional outbox)]
    Worker --> Outbox
    Worker --> Target[worldcashbox release receiver]
    Target --> Snapshot[(active release snapshot)]
    Worker --> Media[(S3-compatible media)]
    Office[Office issuer/site registry] --> API
    Hub[Content Hub] --> API
    ERP[СБИС connector] --> API
```

## 2. Service boundaries

| Component | Responsibility |
|---|---|
| Office | JWT issuer, tenant/module grants, canonical site identity API |
| Sites API | entries, schemas, revisions, releases, permissions, audit, integrations |
| Sites worker | durable delivery, reconciliation, import and retry |
| Sites web | site-scoped operational UI |
| Site receiver | validate, stage, atomically activate and acknowledge release |
| Hub connector | approved article projection; no CMS editing ownership |
| ERP connector | update only ERP-owned catalog projection fields |

Каждый модуль имеет собственную БД. Межмодульные чтения чужих таблиц запрещены.

## 3. Core data model

```text
SiteRef(id, org_id, site_key, registry_version, origins, active)
SiteGrant(id, org_id, site_id, user_sub, permission)
ContentType(id, org_id, site_id, key, schema_version, json_schema, ui_schema, active)
Entry(id, org_id, site_id, content_type_id, entry_key, archived_at)
Revision(id, org_id, entry_id, number, payload, payload_checksum,
         base_revision_id, workflow_status, created_by, created_at)
Asset(id, org_id, site_id, version, storage_key, mime, size, checksum, alt, archived_at)
Release(id, org_id, site_id, environment, number, status, manifest_checksum,
        rollback_of_id, created_by, created_at, observed_at)
ReleaseItem(release_id, entry_id, revision_id)
ReleaseAsset(release_id, asset_id)
DeliveryAttempt(id, release_id, attempt, status, request_id, error_code, started_at, finished_at)
ObservedDeployment(site_id, environment, release_id, manifest_checksum, observed_at)
Integration(id, org_id, site_id, kind, status, secret_ref, config, updated_at)
SyncRun(id, integration_id, idempotency_key, status, counts, started_at, finished_at)
AuditEvent(id, org_id, site_id, actor_sub, action, entity_type, entity_id,
           result, request_id, metadata, created_at)
OutboxEvent(id, org_id, topic, aggregate_id, payload, status, attempts, available_at, claimed_at)
```

Обязательные constraints:

- unique `(org_id, site_key)`;
- unique `(site_id, content_type_id, entry_key)` для active entries;
- unique `(entry_id, number)`;
- unique `(site_id, environment, number)` для releases;
- unique `SyncRun.idempotency_key` и `OutboxEvent` delivery key;
- все FK-пути проверяемо остаются внутри одного `org_id`.

## 4. Revision and workflow model

- Payload существующей revision никогда не обновляется.
- `POST revision` принимает `base_revision_id`; несовпадение с head → 409.
- Approval относится к конкретной revision/checksum.
- Новая revision после approval снова `draft`.
- Entry archive — soft delete. Published projection меняется только новым release.
- Audit append-only; обычный API не предоставляет update/delete audit.

## 5. Schema manifest

Формат v1: JSON Schema 2020-12 + отдельный ограниченный `ui_schema`.

```json
{
  "content_type": "promotion",
  "schema_version": 1,
  "renderer_contract": "worldcashbox@1",
  "schema": {},
  "ui": { "order": [], "widgets": {} }
}
```

`ui_schema` выбирает только allowlisted widgets; произвольный JavaScript запрещён. Manifest подписывается/версионируется вместе с adapter contract. API повторно валидирует payload независимо от UI.

Первый renderer contract — `worldcashbox@1`. Он использует небольшие page-family schemas и route-specific manifests вместо одного универсального page type. Route, section keys/order и renderer component locked. Полная карта: [worldcashbox manifest v0](sites-cms-worldcashbox-manifest-v0.md).

## 6. API outline

Base: `/api/v1`. Все user endpoints используют Office cookie или bearer access token.

```text
GET    /sites
GET    /sites/{site_key}
GET    /sites/{site_key}/content-types
GET    /sites/{site_key}/entries?type=&status=&cursor=&limit=
POST   /sites/{site_key}/entries
GET    /sites/{site_key}/entries/{entry_id}
POST   /sites/{site_key}/entries/{entry_id}/revisions
POST   /sites/{site_key}/entries/{entry_id}/submit-review
POST   /sites/{site_key}/entries/{entry_id}/approve
POST   /sites/{site_key}/entries/{entry_id}/archive
POST   /sites/{site_key}/entries/{entry_id}/restore
POST   /sites/{site_key}/previews
GET    /sites/{site_key}/releases
POST   /sites/{site_key}/releases
POST   /sites/{site_key}/releases/{release_id}/retry
POST   /sites/{site_key}/releases/{release_id}/rollback
GET    /sites/{site_key}/deployment
POST   /sites/{site_key}/media
POST   /sites/{site_key}/integrations/{kind}/test
GET    /sites/{site_key}/sync-runs
POST   /sites/{site_key}/sync-runs
GET    /sites/{site_key}/audit
```

Conflict response:

```json
{
  "error": {
    "code": "revision_conflict",
    "message": "Запись уже была изменена",
    "request_id": "uuid",
    "details": { "expected": "revision-id", "actual": "revision-id" }
  }
}
```

Machine endpoints используют отдельные scoped credentials:

```text
POST /machine/v1/hub/articles
POST /machine/v1/erp/catalog-sync
POST /receiver/v1/releases/{release_id}   # реализуется на target site
GET  /receiver/v1/deployment
```

## 7. Release contract

```json
{
  "release_id": "uuid",
  "org_id": "wcb",
  "site_key": "worldcashbox",
  "environment": "production",
  "release_number": 12,
  "renderer_contract": "worldcashbox@1",
  "manifest_checksum": "sha256:...",
  "entries": [
    {
      "content_type": "promotion",
      "entry_key": "summer-offer",
      "schema_version": 1,
      "revision_id": "uuid",
      "payload_checksum": "sha256:...",
      "payload": {}
    }
  ],
  "assets": [],
  "created_at": "2026-09-15T00:00:00Z"
}
```

Receiver algorithm:

1. Authenticate machine credential and bind it to exact org/site/environment.
2. If `release_id` already applied, return stored acknowledgement.
3. Validate contract, supported schemas, asset availability and checksums.
4. Write complete snapshot into a staging location.
5. Atomically switch active pointer/rename snapshot.
6. Trigger framework cache invalidation.
7. Persist and return `{release_id, manifest_checksum, applied_at}`.

Никаких partial success внутри одного release. Неудача до шага 5 сохраняет прежний active snapshot.

## 8. Durable delivery

Создание Release и OutboxEvent происходит в одной DB transaction. Worker атомарно claims доступное событие с lease, продлевает или освобождает lease, хранит attempts и восстанавливает stale `claimed` jobs.

Retry: 30 секунд, 2 минуты, 10 минут; затем `failed` и ручной retry. Timeout после отправки переводит попытку в `unknown`, после чего worker сначала вызывает deployment status, а не слепо публикует повторно.

Redis ускоряет wake-up, но потеря Redis не теряет outbox jobs.

## 9. Preview

- CMS создаёт immutable preview snapshot и short-lived signed token (10 минут).
- Token содержит audience target site, org/site, preview id и expiry.
- Target preview route читает snapshot через authenticated fetch или принимает отдельную preview delivery.
- Response содержит `noindex, nofollow`, не использует production cache key и показывает banner «Предпросмотр».
- Preview не меняет observed production release.

Для первой вертикали рекомендуется preview delivery тем же receiver contract с `environment=preview`.

## 10. Auth and authorization

Проверки JWT: signature/algorithm, `iss`, `aud` contains `sites`, `type=access`, `exp`, non-empty `sub`/`org_id`, `modules` contains `sites`. Пустые claims запрещены.

После identity gate API проверяет `SiteGrant`. Permissions: `read`, `edit`, `approve`, `publish`, `rollback`, `manage_integrations`, `manage_schema`, `manage_access`.

Каждый repository/service method принимает explicit `org_id`; получение объекта только по UUID без tenant predicate запрещено и покрывается тестом.

## 11. Media

- Browser получает короткоживущий presigned upload только после permission check.
- Finalize endpoint сверяет size, MIME signature и checksum; изображения декодируются безопасной библиотекой.
- Storage key включает tenant/site/asset/version, но не пользовательский filename.
- Публичный URL immutable; замена создаёт новую version.
- Metadata soft-deleted; object purge выполняется отдельным retention job только без references.
- Default managed provider v1 — Beget S3. Код зависит только от внутреннего object-storage interface и S3-compatible semantics, а не от Beget-specific SDK.
- Deployment profile выбирает ровно один adapter: managed Beget S3, customer-owned S3/MinIO или local filesystem для single-server/dev. Local adapter не является shared multi-instance production storage.
- Credentials принадлежат tenant/deployment profile, разрешаются server-side через `secret_ref` и не записываются в content payload.

## 12. ERP sync

Connector нормализует вход в staging rows, затем классифицирует каждое поле по ownership policy. Apply выполняется одной bounded transaction batch; результат содержит applied/skipped/rejected/conflicted.

Sync не создаёт release автоматически в первой версии. Оператор просматривает изменения и публикует обычным workflow. Scheduler можно добавить после доказанной стабильности.

Категоризация работает как proposal: правило/СБИС предлагает category, человек подтверждает CMS-owned значение. После подтверждения импорт не меняет category/subcategory; новое несовпадение создаёт новый proposal/conflict.

## 13. Hub and Chat integration

- Hub отправляет approved article с stable Hub post/version reference.
- CMS хранит read-only projection и включает её в release; edit action возвращает Hub deep-link.
- Один connection mode enum исключает одновременный `direct` и `via_cms` publish.
- Chat API предоставляет status/deep-link; CMS не читает chat DB и не проксирует сообщения.

## 14. UI information architecture

```text
Сайты
└── worldcashbox.ru
    ├── Обзор
    ├── Страницы и SEO
    ├── Акции
    ├── Каталог
    ├── Медиа
    ├── Публикации
    ├── Интеграции
    └── Настройки
```

Обзор показывает только actionable состояние: drafts, failed/unknown releases, sync freshness и desired/observed drift. Hub articles и Chat conversations не дублируются списками.

## 15. Migration

- Export legacy JSON/media с checksum manifest и backup вне runtime.
- Import сохраняет legacy IDs в mapping table, повторный запуск идемпотентен.
- Reconciliation: counts, checksums и выборочная предметная сверка.
- Shadow/preview adapter запускается до production.
- Cutover по content type, а не «всё сразу».
- Legacy write route после cutover возвращает read-only response/redirect.
- Удаление legacy кода — отдельный change после rollback window.

## 16. Testing strategy

| Layer | Обязательные проверки |
|---|---|
| Unit | schema validation, transitions, permission matrix, ownership policy, checksum |
| DB integration | tenant isolation, optimistic conflict, outbox atomicity, stale claim recovery |
| Contract | CMS ↔ receiver, Hub ↔ CMS, ERP normalized input |
| Migration | idempotent import, counts/checksums, CMS-owned field preservation |
| Failure | timeout after apply, retry, duplicate release, bad checksum, unsupported schema |
| Security | forged/expired/wrong-aud token, cross-tenant UUID, upload spoof, secret redaction |
| Browser | edit/preview/publish/rollback, empty/error/loading, desktop and mobile critical actions |
| Operations | backup restore, receiver rollback, CMS/Redis/target outage |

## 17. Deployment and operations

- Планируемый domain: `sites.worldcashbox.ru`.
- Отдельные API/web/worker processes и PostgreSQL database.
- Readiness проверяет DB и обязательную конфигурацию; Redis failure влияет на latency, но не делает ложный publish success.
- Metrics: queue age, delivery attempts, failed/unknown releases, reconciliation drift, sync freshness, auth denies.
- Alerts: stale outbox, repeated publish failure, checksum drift, backup/restore failure, ERP freshness threshold.
- Production enablement только после restore drill и проверенного rollback.

## 18. Implementation slices

1. Repo scaffold, migrations, fail-closed SSO/tenant isolation and `site_settings@1` revision flow.
2. Minimal Office site registry contract and `worldcashbox` provisioning: сначала Office-owned Slice 02A, затем Sites consumer Slice 02B.
3. Preview snapshot and target receiver.
4. Release/outbox/reconciliation/rollback.
5. Beget S3 media adapter and promotions/media migration.
6. `site_settings` + `home@1` production canary.
7. Remaining page-family migration batches from the route inventory.
8. ERP projection, CMS-owned category proposal flow and catalog migration.
9. Catalog parity/cutover and legacy redirect.
10. Hub/Chat status connectors and operational hardening.

Каждый slice заканчивается тестируемым вертикальным результатом; UI без durable contract или adapter без reconciliation не считается завершённой фичей.

## 19. Open technical decisions

- Provisioning/reconciliation transport для Sites consumer в Slice 02B. Registry location и Office API boundary приняты в `sites-cms-slice-02a-office-registry-brief.md`.
- Retention сроки archived drafts, failed attempts и orphaned media.
- Нужен ли Redis в самом первом dev slice или достаточно DB polling до worker hardening.
- Beget bucket topology, credential rotation и CDN/custom-domain runbook.
