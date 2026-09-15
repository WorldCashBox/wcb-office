# PRD Notes: WCB Sites CMS

> Scope: `sites-cms`. Исследование и варианты решения. Финальные нормативные документы: `sites-cms-prd.md`, `sites-cms-tech.md`, ADR-0001 и source-of-truth matrix.

## Исходная потребность

- Управлять несколькими сайтами WCB из одного интерфейса без правки кода для обычных контентных операций.
- Перенести mini-CMS `worldcashbox.ru/admin` в общий продаваемый модуль.
- Сохранить Content Hub и Site Chat отдельными SKU.
- Позже подключать клиентские сайты, не превращая продукт в универсальный конструктор сайтов.
- Использовать Office как единый вход, но не помещать CMS-код в Office.

## Подтверждённое текущее состояние

| Область | Сейчас | Вывод для CMS |
|---|---|---|
| Office | SSO, `org_id`, module entitlements, меню | platform control plane, не CMS runtime |
| Content Hub | статьи, research, moderation, versions, publish adapters | владеет редакционным workflow; интеграция, не поглощение |
| Site Chat | отдельный runtime, site provisioning, inbox | connection tile и deep-link; сообщения вне CMS |
| worldcashbox admin | товары, категории, акции, изображения; JSON на диске | миграционный источник, не целевая архитектура |
| worldcashbox blog | Hub пишет `data/articles/{slug}.json` | direct adapter сохраняется для Hub без CMS |
| СБИС | импорт цены, остатка, ID и части карточки | обязательно field-level ownership |
| Site pages | React/TypeScript и SEO-конфиги в репозитории | CMS редактирует только поля из manifest, renderer остаётся кодом |

## Сравнение действующих сайтов

| Сайт | Подтверждённый полезный паттерн | Ограничение |
|---|---|---|
| Digital | typed page data + общий page-family renderer | широкий optional type и route-specific branches нельзя делать универсальным CMS contract |
| Evobox | отдельные products/solutions/offers/services и stable slugs | импортные и ручные поля пока смешаны в одном JSON |
| Technostroy | единый `getContent()` boundary и предметные admin editors | whole-object JSON PUT, lost-update risk, нет revisions/releases |
| worldcashbox | общий renderer типовых catalog categories и централизованный SEO map | 38 public routes, большая часть маркетингового content hardcoded в JSX |

Подробности: [reference-sites analysis](sites-cms-reference-sites-analysis.md) и [worldcashbox inventory](sites-cms-worldcashbox-content-inventory.md).

## Constraints

- Отдельный runtime и репозиторий; общий только auth, tenant identity, site identity и UI package.
- Первый rollout не должен менять Digital, Evobox, fn-kassa или Technostroy.
- Существующая `/admin` работает до подтверждённого паритета.
- Никаких production-записей без revision, release и audit.
- Секреты не попадают в git, browser bundle, payload или логи.
- Один write-owner на поле; last-write-wins между CMS и ERP запрещён.
- Команда небольшая: предпочтителен modular monolith, а не microservices.

## Inferred Patterns from Codebase

| Edge case | Evidence | Решение |
|---|---|---|
| Удаление | Office и Hub используют `deleted_at`/archive | soft delete; restore доступен до retention purge |
| Версии | Hub хранит `PostVersion` и diff | новая сохранённая редакция создаёт immutable revision |
| Конкурентная правка | version-aware формы Hub | optimistic concurrency через `base_revision_id` / `If-Match` |
| Валидация | Pydantic в API, inline validation в site admin | Pydantic + JSON Schema; одинаковые правила на API и UI |
| Пустые списки | отдельные empty states в текущих UI | contextual empty state с одним следующим действием |
| Загрузка | явные loading состояния | skeleton для списков, pending state для команд |
| Ошибка async | retry в СБИС и Hub | bounded retry; оператор видит последнюю ошибку и request id |
| Идемпотентность | Office notifications используют idempotency key | `release_id` и import run id уникальны |
| Пагинация | Hub API имеет page/limit | cursor pagination, default 25, maximum 100 |

## Edge cases

### Обработаны в требованиях

- Два редактора сохраняют одну базовую ревизию → второй получает conflict, данные не теряются.
- Пользователь ушёл со страницы с несохранёнными изменениями → предупреждение; autosave не публикует.
- Publish на target завершился timeout → статус остаётся `unknown/failed`, reconciliation проверяет observed release до retry.
- Повтор одного `release_id` → target возвращает прежний acknowledgement.
- Несовместимая schema version → release блокируется до миграции adapter/runtime.
- Частичный catalog import → run не объявляется успешным; применённые и отклонённые записи перечислены.
- СБИС недоступен → последний подтверждённый каталог остаётся опубликованным, freshness warning виден оператору.
- Import предлагает изменить CMS-owned поле → предложение/конфликт, но не скрытая перезапись.
- Удаляется используемый media asset → операция блокируется, показываются ссылки из draft и releases.
- Сломано изображение → публикация блокируется для required asset; optional asset можно удалить из draft.
- Slug уже существует → validation error в пределах `(site, content_type)`.
- Domain сайта изменён → история release сохраняет прежний origin; новые операции используют новую registry version.
- Пользователь потерял entitlement во время открытой сессии → следующая команда получает 403; UI закрывает mutation controls.
- CMS доступна, site runtime недоступен → редактирование черновиков работает, publish queue не теряется.
- CMS недоступна → опубликованный сайт продолжает работать на последнем release.
- Rollback → создаётся новая audited operation, применяющая snapshot предыдущего release.
- Hub и CMS случайно настроены на двойную доставку статьи → connection validation блокирует один из путей.
- Пустой сайт/тип контента → объяснение и CTA; демо-данные автоматически не создаются.

### Рабочие продуктовые допущения

- Один человек может иметь и `edit`, и `publish`; обязательное разделение обязанностей — будущая policy.
- Архив можно восстановить; физическое удаление — отдельная административная retention operation.
- Видео и SVG upload не входят в первую вертикаль.
- UI оптимизируется под desktop/tablet; критические publish/rollback действия доступны с мобильного, сложное редактирование — нет.

## Варианты архитектуры

### Option A — отдельный WCB Sites modular monolith (выбран)

Next.js web + FastAPI API + PostgreSQL + worker/Redis + S3-compatible media. CMS хранит entries/revisions/releases и доставляет immutable release через adapters.

Плюсы:

- соответствует модульной стратегии и независимому SKU;
- использует проверенный стек Office/Chat/Hub;
- даёт транзакционную модель и безопасную миграцию;
- можно эволюционно выделить worker или media service.

Минусы:

- новый runtime и эксплуатационный контур;
- нужен контракт platform site registry;
- потребуются adapters для разных стеков сайтов.

### Option B — расширить Content Hub до CMS

Плюсы: готовые tenant, Site, MediaAsset, versions и UI. Минусы: смешение редакционного и операционного workflow, зависимость SKU, сложная модель прав и владения статьями. Отклонено ADR-0001.

### Option C — общий UI над существующими site admin API

Плюсы: самый быстрый визуальный результат. Минусы: данные остаются на сайтах, нет общей revision/release модели, каждый новый сайт требует bespoke CRUD, rollback и аудит не гарантируются. Отклонено как целевая архитектура; допустимо только как временный migration facade.

## Transport alternatives

| Вариант | Плюсы | Минусы | Решение |
|---|---|---|---|
| Push release | сайт независим от CMS на чтении; близок текущему API | нужен надёжный receiver | выбран для v1 |
| Runtime pull | мгновенный headless API | CMS становится runtime dependency сайта | не для v1 |
| Git publish | естественная история и deploy | медленно, сложные credentials/conflicts | будущий adapter |

## Product boundaries

- CMS: страницы, SEO, site settings, promotion, media, presentation fields, release history.
- Hub: research, article drafts, editorial approval and versions.
- Chat: widget config, conversations, messages and retention.
- ERP: price, stock, warehouse, external IDs.
- Site repo: renderer, routes, layouts and executable code.

## Подтверждённые решения после продуктового обсуждения

1. Категория товара CMS-owned. СБИС/rule предлагает mapping, человек подтверждает; последующий импорт не перезаписывает.
2. Первый продуктовый scope охватывает редактируемый content всех существующих страниц `worldcashbox.ru`; порядок поставки — batches по page family.
3. CMS не позволяет создавать, удалять и переставлять sections, менять routes или layout. Все slots фиксированы versioned manifest.
4. Managed storage v1 — Beget S3 через provider-neutral interface. Customer-owned S3/MinIO и local filesystem предусмотрены для self-hosted/dev.

Открыты только детали реализации: registry API, retention, credentials rotation и точные field maps/limits каждого migration batch.
