# Sites CMS: source-of-truth matrix

- Статус: Proposed
- Дата: 2026-09-15
- ADR: [ADR-0001](adr/0001-sites-cms-product-boundaries.md)

## Как читать матрицу

`Write-owner` — единственный компонент, которому разрешено создавать каноническое изменение. Остальные компоненты могут иметь read model, cache, preview или опубликованную проекцию, но не становятся совладельцами данных.

Перед добавлением новой интеграции команда должна определить:

1. стабильный ключ сущности;
2. write-owner всей сущности или каждого синхронизируемого поля;
3. направление передачи;
4. политику конфликта и повторной доставки;
5. способ сверки фактического состояния;
6. rollback или recovery path.

Если write-owner определить нельзя, интеграция не готова к реализации.

## Матрица владения

| Данные / capability | Канонический write-owner | Допустимые проекции и читатели | Направление изменения | Конфликт и восстановление |
|---|---|---|---|---|
| Organization / tenant | Office control plane | CMS, Hub, Chat | Office → modules через token/provisioning | Module не создаёт tenant с тем же внешним ключом самостоятельно; несовпадение `org_id` блокирует запрос |
| Пользователь и основная identity | Office control plane | Локальный user stub в каждом модуле | Office → modules через SSO | Локальный stub не меняет email/identity; отозванный доступ проверяется fail-closed |
| Module entitlements | Office control plane | Навигация и access gates модулей | Office → modules через JWT/API | Отсутствующий `modules` или нужный module id означает deny |
| Стабильная identity сайта `(org_id, site_key)` | Platform site registry | CMS Site, Hub Site, Chat Site, Analytics | Registry → modules | Локальный UUID не используется как межмодульный ключ; конфликт domain/site_key требует ручного разрешения администратором |
| Domain, canonical origin, environment | Platform site registry | Все site-aware модули | Registry → modules | Изменение origin не переписывает историю release; новые операции используют новую версию registry |
| Renderer, routes, templates, executable code | Репозиторий и deploy pipeline сайта | CMS manifest описывает только поддерживаемые поля | Site code → deployed runtime | CMS не генерирует и не патчит произвольный код; несовместимая schema version блокирует release |
| CMS schema manifest | Sites CMS совместно с версионируемым site adapter | CMS UI, validator сайта | Adapter/schema package → CMS и site runtime | Схема неизменяема в рамках версии; breaking change получает новую version и migration |
| Site settings, contacts, navigation fields | Sites CMS | Опубликованная проекция на сайте | CMS Revision → Release → Site | Out-of-band правка runtime считается drift; canonical значение восстанавливается повторным release |
| Page content, FAQ и page-level SEO | Sites CMS | Site renderer, preview runtime, search/analytics readers | CMS Revision → Release → Site | Одновременная правка разрешается optimistic concurrency по revision; при конфликте пользователь делает merge |
| Promotion, если нет внешней master-системы | Sites CMS | Site renderer, Hub read-only integration при необходимости | CMS → Site | Если подключается внешний owner, владение фиксируется до sync; last-write-wins запрещён |
| Product identity внутри CMS | Sites CMS, связанная с immutable external reference | Site renderer, ERP projection | CMS ↔ ERP connector по явному mapping | Смена внешнего ID — отдельная audited operation; совпадение по названию не считается identity |
| Название, описание, SEO, изображения и видимость товара | Sites CMS, если поле не объявлено ERP-owned | Site renderer; ERP может читать, но не перезаписывать | CMS → Site | Импорт сохраняет CMS-owned поля; нарушение field policy останавливает import и создаёт ошибку сверки |
| Цена, остаток, склад и внешние ID товара СБИС | СБИС / ERP | CMS read model, Site renderer | ERP → CMS projection → Release/Site | Ручное редактирование в CMS запрещено или явно временное с expiry; следующий import не выполняет скрытый merge |
| Категория товара | Определяется policy конкретного connector | CMS и ERP projections | Только от назначенного owner | До миграции worldcashbox нужно выбрать: ERP-owned, CMS-owned или rule-derived; два write-owner запрещены |
| Research, sources и AI-generation context статьи | Content Hub | CMS показывает только статус/ссылку | Hub internal | CMS не копирует research для редактирования; удаление и retention выполняет Hub |
| Черновик, версии и approval статьи Hub | Content Hub | CMS read-only projection при установленной интеграции | Hub internal → approved output | Статья Hub не редактируется в CMS; действие «изменить» ведёт в Hub |
| Опубликованная статья при наличии CMS | Content Hub владеет редакционным содержимым; CMS владеет release snapshot | Site renderer | Hub approved output → CMS connector → immutable Release → Site | Повторная доставка идемпотентна; CMS не форкает статью; update начинается в Hub и создаёт новый release |
| Опубликованная статья без CMS | Content Hub | Site runtime projection | Hub → direct site adapter | Hub хранит publish log и выполняет retry; сайт подтверждает применённую версию |
| CMS Revision | Sites CMS | Preview и release builder | CMS internal | Revision неизменяема после создания; изменение создаёт следующую revision |
| CMS Release и publish audit | Sites CMS | Site adapter status, Office notifications | CMS → Site → acknowledgement | `release_id` идемпотентен; checksum mismatch означает failure; rollback повторно применяет предыдущий release |
| Фактически применённая версия сайта | Site runtime сообщает, CMS хранит observed state | CMS reconciliation UI | Site → CMS acknowledgement/health | Несовпадение desired и observed помечается drift; success без acknowledgement запрещён |
| CMS media asset для страниц/каталога | Sites CMS | Site renderer через immutable URL или release reference | CMS → provider-neutral storage adapter (Beget S3 managed v1; customer S3/MinIO/local profiles) → Site | Asset нельзя физически удалить, пока на него ссылается release; замена создаёт новый asset/version |
| Исходный media asset редакционной статьи | Content Hub | CMS release snapshot и Site renderer | Hub → publish connector | CMS не становится редактором оригинала; опубликованная ссылка/копия должна быть immutable для release |
| Chat site provisioning и widget configuration | Site Chat | CMS connection tile, Site runtime loader | Chat → Site integration | CMS не меняет конфигурацию Chat напрямую без его API; недоступность Chat не блокирует публикацию сайта |
| Диалоги, visitor identity, сообщения, attachments | Site Chat | CRM/webhook projections по отдельному контракту | Chat internal → adapters | CMS не хранит и не удаляет chat history; retention и recovery принадлежат Chat |
| Analytics и поисковые метрики | Analytics provider / analytics module | Office/CMS read-only dashboards | Provider → analytics projection | Метрики не редактируются CMS и не участвуют в content release как canonical data |
| Adapter credentials и publish secrets | Модуль, выполняющий исходящий вызов | Только server-side secret resolver этого модуля | Secret store → runtime process | Секреты не входят в JWT, manifest, release payload, логи или audit body; ротация не меняет identity сайта |

## Field ownership для каталога worldcashbox.ru

Эта таблица является стартовой политикой миграции. Поле, отсутствующее в ней, нельзя автоматически переносить или синхронизировать до классификации.

| Группа полей | Рекомендуемый owner | Поведение CMS |
|---|---|---|
| `sbisId`, price-list id, warehouse id | СБИС | read-only, используется для mapping |
| Цена и время обновления цены | СБИС | read-only; показывает freshness и ошибку sync |
| Остаток, наличие и время обновления остатка | СБИС | read-only; ручной override только отдельным будущим решением |
| Название для витрины | CMS | импорт может предложить изменение, но не применяет его скрыто после первоначального mapping |
| Описание и характеристики для витрины | CMS | ручная редактура с revisions |
| Категория и подкатегория | CMS | СБИС/правило создаёт proposal для mapping; применение требует подтверждения; последующий импорт не меняет подтверждённое значение |
| Изображения для витрины | CMS | импортируемое изображение создаёт asset/proposal; опубликованная версия контролируется CMS |
| SEO title, description, slug | CMS | versioned, с уникальностью slug в рамках site и content type |
| Видимость и merchandising order | CMS | не перезаписывается импортом |
| Variant group и default variant | CMS, если СБИС не предоставляет устойчивую модель | изменения audited; импорт не разрывает группу |

## Разрешённые межмодульные команды

| Producer | Consumer | Команда / событие | Что запрещено |
|---|---|---|---|
| Office | CMS / Hub / Chat | auth claims, entitlement, tenant/site provisioning | Передавать общие DB credentials или разрешать модулю трактовать пустой entitlement как allow |
| Hub | CMS | создать или обновить read-only article projection и запросить release | Редактировать CMS pages, catalog или site settings |
| CMS | Site | preview/apply immutable release | Патчить произвольные файлы и executable code |
| Hub | Site | direct publish, только когда CMS connector не используется | Одновременно публиковать ту же статью напрямую и через CMS |
| ERP connector | CMS | обновить только ERP-owned поля и sync status | Перезаписывать CMS-owned presentation fields |
| Chat | Site | provisioning/widget configuration | Передавать inbox ownership в CMS |
| CMS | Chat | запросить connection status или открыть deep-link | Читать/изменять сообщения через внутреннюю БД Chat |

## Инварианты приёмки

Архитектурная или продуктовая задача по Sites CMS не считается готовой, если нарушен хотя бы один пункт:

- для каждого изменяемого поля указан один write-owner;
- каждый запрос ограничен `org_id` и проверенным `site_key`;
- новый модуль проверяет entitlement fail-closed;
- draft не изменяет production до создания release;
- повторная доставка одного `release_id` безопасна;
- publish success подтверждён target runtime и checksum/version;
- существует проверенный rollback на предыдущий release;
- ERP import не изменяет CMS-owned поля;
- Hub article нельзя независимо редактировать в CMS;
- Chat data не хранится в CMS;
- adapter secret не попадает в browser, payload или audit log;
- несовместимая schema version блокирует публикацию до миграции;
- out-of-band drift обнаруживается и виден оператору.

## Оставшиеся технические решения

Расположение registry решено: v1 реализуется внутри Office API; отдельный control-plane service не создаётся. Контракт Office зафиксирован в [Slice 02A brief](sites-cms-slice-02a-office-registry-brief.md).

1. Детальный provisioning/reconciliation consumer contract для Slice 02B.
2. Формализация backward compatibility JSON Schema manifest.
3. Credentials/rotation contract для Beget S3 и customer-owned storage.
4. Retention сроки revisions, releases и orphaned media.
5. Нужен ли отдельный approval role или достаточно scoped permission `publish`.
