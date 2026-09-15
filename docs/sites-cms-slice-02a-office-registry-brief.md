# WCB Sites CMS — Slice 02A: Office site registry

Статус: approved for implementation  
Рабочий репозиторий: `internal/platform/office`  
Следующий slice: 02B в отдельном репозитории `WorldCashBox/wcb-sites`

## Результат slice

Office становится единственным владельцем platform site identity и выдаёт минимальный tenant-scoped registry contract. Новый Sites CMS получает самостоятельный module id и audience `sites`, не ломая существующий модуль `site`.

Вертикальный результат:

1. Office умеет хранить и отдавать запись сайта `worldcashbox` для tenant `wcb`;
2. пользователь с назначенным модулем `sites` получает JWT с `aud` containing `sites` и `modules` containing `sites`;
3. пользователь другого tenant или без `sites` не может прочитать registry, а non-admin не может его изменять;
4. контракт пригоден для идемпотентного consumption/reconciliation в Slice 02B.

## Принятые решения

- Registry физически реализуется внутри Office API. Отдельный control-plane service в v1 не создаётся.
- `site` и `sites` — разные module ids:
  - `site` — существующая legacy-админка `worldcashbox.ru/admin`, не переименовывается и не удаляется;
  - `sites` — новый WCB Sites CMS, `https://sites.worldcashbox.ru`.
- Наличие `sites` в audience означает, что issuer знает этот тип потребителя. Доступ пользователя всё равно определяется отдельным `modules` claim.
- Пустой список модулей не означает «все модули».
- `org_id` берётся из authenticated actor, а не из request body/path.
- `site_key` неизменяем после создания. Удаления нет: используется `active=false`.
- Secrets, receiver credentials, media settings и content data в registry не хранятся.

## Модель

Минимальная запись registry:

```text
PlatformSite(
  id UUID primary key,
  org_id string not null,
  site_key string not null,
  name string not null,
  origins JSONB not null,
  active boolean not null,
  registry_version integer not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

Constraints:

- unique `(org_id, site_key)`;
- `site_key`: lowercase ASCII slug `[a-z0-9][a-z0-9-]{0,62}`;
- `origins`: непустой object `environment -> absolute origin`; разрешённые environment в этом slice — `production`, `preview`;
- origin нормализуется до `scheme://host[:port]`, без path/query/fragment и trailing slash;
- production допускает только `https`; localhost/http разрешены только вне production;
- каждое semantic update атомарно увеличивает `registry_version` на 1;
- no-op PATCH не увеличивает version.

Начальный seed, идемпотентный и не перезаписывающий ручные изменения:

```json
{
  "org_id": "wcb",
  "site_key": "worldcashbox",
  "name": "worldcashbox.ru",
  "origins": {
    "production": "https://worldcashbox.ru",
    "preview": "https://worldcashbox.ru"
  },
  "active": true,
  "registry_version": 1
}
```

Новая таблица создаётся существующим `Base.metadata.create_all`; `scripts/seed.py` создаёт только отсутствующую seed-запись. Введение полноценного Alembic lifecycle для всего Office не входит в этот slice.

## Office API

Base path: `/api/v1/platform/sites`.

```text
GET   /api/v1/platform/sites
GET   /api/v1/platform/sites/{site_key}
POST  /api/v1/platform/sites
PATCH /api/v1/platform/sites/{site_key}
```

Правила:

- все endpoints требуют authenticated access token и module `sites`;
- GET возвращает только записи `user.org_id`;
- POST/PATCH дополнительно требуют role `admin`;
- body не принимает `org_id`, `id`, timestamps или текущую `registry_version`;
- PATCH принимает обязательный `base_registry_version`; stale version возвращает `409 registry_conflict`;
- duplicate `(org_id, site_key)` возвращает deterministic `409 site_key_conflict`;
- неизвестный или чужой `site_key` возвращает `404`, без tenant existence leak;
- create/update записываются в существующий append-only Office audit без secrets/full payload dump.

Response обязан быть стабильным DTO с полями модели. Ошибки должны использовать текущий Office HTTP style; новый общий error framework в этом slice не вводится.

## Auth/module changes

- добавить `sites` в `Settings.audiences`, сохранив `site`;
- добавить `sites` в `tenants/wcb/modules.yaml` и `tenants/_template/modules.yaml` как отдельный sellable module;
- существующие user grants не переписывать массово и не заменять `site` на `sites`;
- исправить `modules_for_user([]/None)`: пустой grant возвращает пустой список, а не все модули;
- обновить auth contract tests так, чтобы они проверяли membership обязательных audiences, а не хрупкое равенство старому полному списку.

## Обязательные тесты

- access JWT содержит audience `sites`;
- `modules` содержит `sites` только когда он назначен пользователю;
- legacy `site` остаётся валидным module/audience;
- `modules_for_user([])` и `modules_for_user(None)` не выдают модули;
- module gate: missing `sites` -> 403;
- read/write tenant isolation, включая запрос по известному чужому `site_key`;
- non-admin write -> 403;
- duplicate key -> 409;
- invalid origin/site key -> 422;
- stale `base_registry_version` -> 409, данные не изменены;
- semantic PATCH увеличивает version ровно на 1, no-op PATCH не увеличивает;
- seed повторяется без duplicate и не перезаписывает изменённую запись;
- полный существующий Office test suite остаётся зелёным.

DB-integrity проверки должны выполняться на отдельной disposable test database. Запрещено очищать или переиспользовать production/development Office DB как test fixture.

## Разрешённая область изменений

- `apps/api/app/config.py`
- `apps/api/app/models.py`
- `apps/api/app/schemas.py`
- `apps/api/app/main.py`
- новый router/service registry внутри `apps/api/app/`
- `apps/api/app/security.py`, `apps/api/app/services/modules.py`, `apps/api/app/routers/users.py` только для описанных auth/module изменений
- `scripts/seed.py`
- `tenants/wcb/modules.yaml`
- `tenants/_template/modules.yaml`
- `tests/`
- `.env.example`, `README.md`, `docs/auth-contract.md` только если контракт/запуск требует синхронизации

## Не входит

- любые изменения в `internal/platform/sites` — это Slice 02B;
- UI registry или CMS UI;
- SiteGrant/permissions внутри CMS;
- preview, publish, release, receiver, outbox, media и storage;
- удаление или переименование legacy `site`;
- автоматическая выдача `sites` всем существующим пользователям;
- отдельный control-plane service;
- production deployment, secrets или remote configuration.

## Stop conditions

Остановиться и сообщить, не импровизируя, если:

- реализация требует читать/писать БД другого модуля;
- нельзя обеспечить tenant isolation без изменения общего auth contract;
- обнаружены несовместимые незакоммиченные изменения в разрешённых файлах;
- тестовый DB URL нельзя доказуемо отличить от production/development DB;
- требуется удалить/переименовать `site` или массово изменить grants.

## Definition of Done

- рабочее дерево до начала зафиксировано в отчёте;
- diff ограничен allowlist;
- контракт и seed реализованы идемпотентно;
- обязательные security/tenant/concurrency tests проходят на disposable PostgreSQL;
- существующие unit tests и web lint/typecheck/build проходят;
- `git diff --check` чист;
- нет commit, push и deploy: результат передаётся на независимое ревью.
