# Product Requirements Document: WCB Sites CMS

> Status: DRAFT v0.2 — product decisions confirmed
>
> Date: 2026-09-15
>
> Scope: `sites-cms`
>
> Technical design: [sites-cms-tech.md](sites-cms-tech.md)

## 1. Проблема

Контент сайтов WorldCashBox управляется несколькими несогласованными способами: часть полей зашита в код, каталог и акции основного сайта правятся в локальной `/admin`, статьи публикуются из Content Hub, а коммерческие данные поступают из СБИС. Для обычной правки требуются разные интерфейсы или разработчик; публикация через JSON-файлы не даёт единой истории, preview, подтверждённого release и rollback.

Нужен самостоятельный продукт **WCB Sites** — мультисайтовая CMS для безопасного управления операционным контентом сайта без деплоя кода. Первая версия доказывает продукт на `worldcashbox.ru`, сохраняя Hub, Chat и ERP отдельными источниками истины.

## 2. Product principles

1. Один интерфейс не означает одну кодовую базу или одну БД.
2. У каждого поля один write-owner.
3. Черновик никогда не меняет production.
4. Публикуется неизменяемый release, а не текущее состояние формы.
5. CMS управляет контентом, но не генерирует executable code и layout.
6. Сайт продолжает работать на последнем release при недоступности CMS.
7. Независимые SKU интегрируются контрактами и deep-links.

## 3. Цели

- Дать менеджеру единое место для правки разрешённого контента нескольких сайтов.
- Убрать необходимость deploy для поддерживаемых page/settings/SEO/catalog operations.
- Обеспечить revision history, preview, publish acknowledgement, audit и rollback.
- Без потерь перенести функции `worldcashbox.ru/admin`.
- Разделить ручные поля каталога и данные СБИС.
- Заложить tenant isolation и adapters для будущих клиентских сайтов.
- Сохранить CMS самостоятельным sellable module id `sites`.

## 4. Non-goals первой версии

- Произвольный drag-and-drop page builder, темы и plugin marketplace.
- Редактирование React/Astro/Django templates и создание новых route.
- Перенос Content Hub или Site Chat внутрь CMS.
- Редактирование статей Hub в CMS.
- Объединённая медиатека всех модулей.
- Подключение Digital, Evobox, fn-kassa и Technostroy в первом rollout.
- Self-service onboarding, billing, white-label и публичный marketplace adapters.
- Ручное управление ERP-owned ценой и остатком.
- Создание, удаление или перестановка секций существующих страниц.

## 5. Пользователи и права

| Persona | Основная задача | Минимальные permissions |
|---|---|---|
| Контент-менеджер | менять тексты, SEO, акции, изображения | read, edit |
| Публикатор | проверять preview и выпускать/откатывать | read, approve, publish, rollback |
| Администратор | сайты, schemas, integrations, grants | все permissions |
| Наблюдатель | смотреть контент, sync и releases | read |
| Разработчик интеграции | подключить renderer и manifest | service credentials, manage adapter |

Один пользователь может совмещать editor и publisher. Каждое approval/publish действие всё равно записывается отдельно.

## 6. Scope первой production-вертикали

### Обязательно

- tenant WCB и site `worldcashbox`;
- Office SSO и entitlement `sites`;
- site switcher, даже при одном доступном сайте;
- content types `site_settings`, page-family content для всех существующих public routes, `page_seo`, `promotion`, `media_asset`;
- entries, immutable revisions, optimistic conflict handling;
- preview на реальном renderer сайта;
- approve, publish, release history, reconciliation и rollback;
- audit log;
- подготовка field ownership и sync run для СБИС;
- импорт существующих promotions/media и всех page fields последовательными migration batches;
- migration facade для legacy `/admin`.
- managed media storage на Beget S3 через provider-neutral interface; customer-owned S3/MinIO и local adapter остаются deployment options.

### Следом, до отключения legacy catalog admin

- `category` и `product_presentation`;
- read-only ERP projection цены/остатка/freshness;
- безопасный импорт с отчётом applied/rejected/conflicted;
- функциональный parity существующих category/product operations.

## 7. Основные пользовательские сценарии

### S1. Изменить и опубликовать контент

1. Пользователь входит через Office и выбирает сайт.
2. Открывает запись, меняет разрешённые schema fields.
3. CMS валидирует и сохраняет новую revision.
4. Пользователь открывает preview, отрендеренный target site.
5. Пользователь с `publish` создаёт release.
6. CMS доставляет release, получает version/checksum acknowledgement.
7. UI показывает production как синхронизированный.

### S2. Конфликт двух редакторов

1. Оба открывают одну revision.
2. Первый сохраняет следующую revision.
3. Сохранение второго получает `409 revision_conflict`.
4. CMS показывает актуальную версию и различия; пользователь переносит нужные изменения вручную.

### S3. Откат

1. Публикатор выбирает ранее успешный release.
2. Видит состав и подтверждает rollback.
3. CMS создаёт новую audited rollback operation и повторно применяет старый snapshot.
4. Target подтверждает version/checksum; история не переписывается.

### S4. Импорт СБИС

1. Пользователь запускает sync или видит scheduled run.
2. Connector обновляет только ERP-owned поля.
3. CMS показывает applied, skipped, rejected и conflicts.
4. CMS-owned поля не изменяются; production использует только подтверждённые данные.

### S5. Hub и Chat

- На странице интеграций видны connection status и последнее успешное событие.
- Действие «Редактировать статью» открывает Hub.
- Действие «Открыть диалоги» открывает Chat.
- Недоступность этих модулей не блокирует CMS editing/publishing.

## 8. Functional requirements

### FR-1. Site context

- Все запросы scoped по `org_id` и `site_key`.
- Пользователь видит только назначенные сайты.
- CMS показывает production/preview origin, status adapter и observed release.

### FR-2. Content schemas

- Каждый content type имеет versioned schema и UI hints.
- API и UI используют одинаковые required fields, limits и enum.
- Breaking schema change создаёт новую version и требует migration.
- Unsupported schema блокирует preview/publish, но не чтение истории.
- Route, renderer, section keys и порядок sections фиксированы manifest и не редактируются в CMS.
- Repeaters управляют только записями внутри заранее предусмотренного slot; они не превращаются в layout builder.

### FR-3. Entries и revisions

- Создание, чтение, редактирование, поиск, фильтры и archive/restore.
- Каждое сохранение создаёт immutable revision с actor и change note.
- Save требует `base_revision_id`; stale base возвращает conflict.
- Списки используют cursor pagination: 25 по умолчанию, максимум 100.

### FR-4. Workflow

- Состояния рабочей revision: `draft`, `in_review`, `approved`, `archived`.
- Пользователь с `edit` создаёт draft; `approve` меняет workflow; `publish` создаёт release.
- Approval сбрасывается при создании новой revision.
- Архивирование опубликованной записи требует нового release, иначе production не меняется.

### FR-5. Preview

- Preview использует реальный site renderer и конкретный draft snapshot.
- Preview URL краткоживущий, scoped по site/revision и не индексируется.
- Preview явно отличается от production.

### FR-6. Releases

- Release неизменяем, принадлежит одному site/environment и содержит точные revisions/assets/schema versions.
- Publish асинхронный и идемпотентный по `release_id`.
- Статусы: `queued`, `delivering`, `succeeded`, `failed`, `unknown`, `rolled_back`.
- Success возможен только после target acknowledgement с совпавшим checksum.
- Оператор видит desired и observed release, retry и diagnostic request id.

### FR-7. Rollback

- Можно выбрать любой совместимый успешный release.
- Rollback не удаляет последующие releases и полностью аудируется.
- Несовместимый schema/runtime блокирует rollback с объяснением.

### FR-8. Media

- Upload JPEG, PNG и WebP до 20 MB с проверкой MIME/signature и dimensions.
- Asset получает immutable id/version, alt text и usage references.
- Нельзя удалить asset, используемый draft или release.
- SVG и video не входят в v1.
- Managed WCB deployment использует Beget S3; выбор provider не должен менять content/media contract.

### FR-9. Catalog/ERP ownership

- Для каждого catalog field указан `cms`, `erp` или `rule` owner.
- ERP-owned поля read-only и показывают source/freshness.
- Import не перезаписывает CMS-owned поля.
- Категория и подкатегория CMS-owned; ERP/rule может создать proposal, применение которого требует подтверждения.
- Частичный run возвращает детальный результат и не маскируется как полный успех.

### FR-10. Integrations

- Hub и Chat представлены status/deep-link карточками.
- Для статьи выбирается ровно один путь: Hub → CMS → Site или Hub → Site.
- Adapter credentials управляются server-side и никогда не возвращаются клиенту.

### FR-11. Audit

- Записываются save, archive/restore, approve, publish/retry, rollback, sync, permission и integration changes.
- Audit содержит actor, tenant, site, entity/revision/release, timestamp, result и request id, но не секреты/payload целиком.

### FR-12. UX states

- У каждого списка есть loading, empty, error и retry state.
- Опасные действия требуют явного confirmation с указанием последствий.
- Несохранённая форма предупреждает при уходе.
- Async operation не блокирует навигацию и доступна в журнале операций.

## 9. Non-functional requirements

| Область | Требование |
|---|---|
| Tenant isolation | 100% queries и jobs scoped по `org_id`; cross-tenant test обязателен |
| Auth | fail-closed `iss`, `aud=sites`, `type`, `exp`, `org_id`, `modules contains sites` |
| Reliability | CMS outage не ломает опубликованный сайт; durable publish jobs и reconciliation |
| Performance | list/read p95 < 500 ms; save p95 < 800 ms без media; UI first useful state < 2 s в рабочей сети |
| Publish | 95% releases подтверждены ≤60 s; timeout не становится ложным success |
| Rollback | подтверждённый предыдущий release восстанавливается ≤2 min |
| Audit | 100% privileged mutations имеют audit event |
| Backup | ежедневный DB backup; документированный restore drill до production cutover |
| Accessibility | keyboard navigation, visible focus, labels/errors; WCAG 2.2 AA для основных flows |
| Observability | structured logs, request/job/release correlation, readiness checks, failure counters |
| Security | secret store, upload validation, rate limits, CSRF-safe cookie flow, no secrets in logs |

## 10. Success criteria

- Менеджер меняет выбранный контент `worldcashbox.ru` без git/deploy и видит его после publish.
- 10 последовательных test releases, включая retry, завершаются без дублей и потери данных.
- Rollback drill возвращает предыдущий snapshot и observed checksum.
- Два конкурентных save не приводят к silent overwrite.
- Test import СБИС не изменяет ни одного CMS-owned поля.
- Legacy promotions/media и затем catalog проходят count/checksum/sample reconciliation.
- После cutover нет production-записей через legacy `/admin`.
- Hub и Chat продолжают работать независимо.

## 11. Migration and rollout

1. Зафиксировать route/content inventory и versioned renderer manifest.
2. Backup legacy JSON/media с checksum manifest.
3. Импорт `site_settings`, затем page families отдельными batches с reconciliation.
4. Для каждого batch: shadow preview на реальном renderer, desktop/mobile и SEO parity.
5. Production canary и cutover соответствующего content type; legacy section read-only.
6. Promotions/media migration.
7. Catalog policy и parity: ERP projection, CMS-owned category proposal flow.
8. Catalog cutover; legacy `/admin` redirect.
9. Наблюдение и rollback window; удаление legacy write paths отдельной задачей.

## 12. Out of scope roadmap

- Digital/Evobox adapters;
- подключение Technostroy как первого внешнего client pattern;
- Git/WordPress adapters;
- localization;
- reusable block library/page composition;
- approval policies «четыре глаза»;
- self-service tenant onboarding и billing.

## 13. Definition of Done первой вертикали

- Все обязательные FR реализованы или явно исключены согласованным change record.
- API contract, schema manifest и source-of-truth matrix синхронизированы.
- Unit, integration, tenant isolation, adapter contract и migration tests зелёные.
- Desktop и mobile browser smoke выполнены на реальном preview.
- Publish retry, target timeout, checksum mismatch и rollback проверены.
- Backup/restore и rollback drills задокументированы.
- Legacy данные сверены; пользовательские изменения не потеряны.
- Runbook, alerts, ownership и support path готовы до production cutover.
- Все 38 текущих public routes сопоставлены manifest и после своих migration batches читают CMS-owned content из release snapshot.
