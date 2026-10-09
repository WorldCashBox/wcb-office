# PRD Notes: переход Office к multi-tenant SaaS

## Raw Requirements

- Вывести Office как самостоятельный продукт со свободной регистрацией и подписками.
- Основной канал — freemium multi-tenant SaaS на общем домене `office.worldcashbox.ru`.
- Пользователь должен создать собственную организацию и управлять её командой.
- Коммерческое предложение ещё проектируется; фиксированные тарифы и trial пока не определены.
- Модель доступа должна позволять собирать тарифы из произвольного набора модулей, функций и лимитов без изменения кода.
- Подписка организации должна определять только подключённые ей возможности, а не пакет «всё подряд».
- Доступ к данным должен быть изолирован по организации.
- Один пользователь может состоять в нескольких организациях и переключать активную организацию уже в v1.
- При регистрации обязательно вводится название команды/компании.
- Отдельная B2C/solo-персона и специальный личный workspace не проектируются; организация из одного участника допустима без отдельного UX.
- Клиентские доработки по умолчанию развиваются как общие фичи, конфигурация или отдельные модули; форки shared SaaS запрещены.
- Коробочные решения и custom domains откладываются; коробка должна использовать тот же код.
- Переход не должен ломать текущую организацию WCB и существующее SSO модулей.
- Приоритет продуктового перехода: Задачи → организации/роли/доступы → Знания и файлы; Сделки позже.
- Content Hub остаётся самостоятельным продуктом/runtime и подключается к Office через общий auth/tenant/entitlements contract.
- Sites остаётся самостоятельным продуктом/runtime и не считается готовым стартовым модулем SaaS-пилота.
- Финансы и WCB-специфичные интеграции остаются внутренними.

## Constraints

- Текущий прод уже использует `User.org_id`, `User.role`, `User.modules` и JWT claims с этими полями.
- Существующие пользователи и данные фактически принадлежат организации `wcb`.
- Auth issuer обслуживает Office, Hub, Tasks, Sites CMS и другие модули.
- Сейчас email пользователя глобально уникален.
- Миграционного фреймворка не найдено; приложение вызывает `Base.metadata.create_all()` на старте, что не выполняет ALTER существующих таблиц.
- В репозитории уже есть несвязанные незакоммиченные изменения; реализацию нужно резать на независимые проверяемые срезы.
- Публичный onboarding и биллинг не должны смешиваться с первой технической миграцией tenant model.

## Inferred Patterns (from codebase)

| Edge Case | Источник | Применяемый паттерн |
|-----------|----------|---------------------|
| Удаление пользователей и доменных сущностей | `apps/api/app/models.py`, `routers/knowledge.py` | Soft delete через `deleted_at`; для org/membership использовать деактивацию/soft delete, а не физический cascade |
| Конфликт email | `routers/users.py` | Нормализованный глобально уникальный email; дубликат возвращает `409` |
| Ошибки API | `routers/auth.py`, `routers/users.py` | `401` для сессии, `403` для прав, `404` без раскрытия чужой сущности, `409` для конфликта |
| Защита login | `routers/auth.py` | Rate limit по IP и email |
| Аудит | `routers/auth.py`, `routers/users.py` | Изменения identity/access и входы пишутся в audit log |
| Права модулей | `dependencies.py`, `security.py` | Сейчас берутся напрямую из `User.modules`; целевая модель должна вычислять effective modules |
| Tenant scope | `routers/deals.py`, platform sites tests | Новые tenant-aware запросы используют `org_id`; известный чужой ID должен выглядеть как `404` |
| Пагинация | `routers/notifications.py`, `routers/partner_leads.py` | Ограниченный `limit` с верхней границей; списки пользователей пока без пагинации |
| Пустые состояния | web pages | Короткое пояснение «Пока пусто / Нет данных» вместо ошибки |
| Миграции схемы | `main.py` | `create_all()` пригоден только для новых таблиц; для безопасного backfill/constraints нужен явный migration mechanism |
| Tenant-safe пример | `services/platform_sites.py`, `tests/test_platform_sites_integration.py` | Пустой org fail-closed; каждый lookup включает org; чужой UUID/key возвращает `404` |
| Legacy fail-open | `routers/finance.py`, `routers/partner_leads.py`, mailings/audit services | `user.org_id or "wcb"` и default `org_id="wcb"` запрещены в публичном SaaS runtime |
| Сессии | `security.py`, `routers/auth.py` | JWT содержит `jti`, но сервер не хранит сессию; logout очищает cookie, не отзывает refresh token |

## Edge Cases

### Auto-handled (following codebase patterns)

- Запрос объекта другой организации возвращает `404`, не раскрывая существование данных.
- Удалённый/заблокированный пользователь или membership не получает новую сессию; refresh перепроверяет состояние в БД.
- Повторная регистрация существующего email возвращает `409`.
- Создание организации, owner membership и стартовых entitlements выполняется одной транзакцией.
- Пустая команда/список приглашений отображается штатным empty state.
- Все изменения членства, ролей, entitlements и активной организации аудитируются.
- Организация `wcb` создаётся backfill-миграцией до включения новых ограничений.
- Внешняя организация не получает WCB-only модули и интеграции даже при прямом запросе URL.
- Изменение пароля, удаление membership и передача owner отзывают связанные серверные сессии.
- Переключение организации выпускает новый tenant-scoped session/token; `org_id` из body/header не используется напрямую как авторизация.

### Требуют продуктового решения

- Конкретные тарифы, trial и бесплатный набор (вне текущей фазы; модель не должна зависеть от их будущих названий).
- Экспорт данных перед удалением организации: состав и формат будут определены отдельным compliance/privacy срезом, но точка расширения обязательна.

## Confirmed by User

- 2026-09-23 — Созвон (Карина / команда): выжимка в `docs/calls/2026-09-23/` — freemium (free: задачник+доска; paid: уведомления/напоминания/триггеры), путь SaaS-подписки с единым шаблоном, коробка только по запросу, биллинг учёта подписок для WCB раньше client self-serve checkout.
- 2026-09-23 — Тарифы/trial ещё не определены; система должна поддерживать произвольную композицию подключаемых модулей и возможностей.
- 2026-09-23 — Multi-org membership и переключение активной организации входят в v1.
- 2026-09-23 — Регистрация сразу запрашивает название команды/компании.
- 2026-09-23 — Отдельный тип физлица/solo не нужен; один участник в обычной организации поддерживается естественно.
- 2026-09-23 — Email обязательно подтверждается до активации организации.
- 2026-09-23 — В membership добавляется роль `owner`; владение можно передать, последнего owner нельзя удалить или понизить без передачи.
- 2026-09-23 — Приглашать участников и назначать доступы могут только `owner` и `admin`.
- 2026-09-23 — Baseline v1: email + password, обязательные email verification и самостоятельный password reset.
- 2026-09-23 — Identity отделяется от способа входа; Yandex ID переносится во второй этап, VK ID добавляется только при подтверждённом спросе.
- 2026-09-23 — MFA учитывается в session/recovery-модели, но не является обязательной для owner/admin в первом релизе.
- 2026-09-23 — Удаление организации: блокировка, 30 дней на восстановление, затем необратимое удаление.
- 2026-09-23 — Приглашение действует 7 дней; owner/admin может отозвать его и отправить повторно.
- 2026-09-23 — Стартовые права новой org берутся из изменяемого `default signup offering`, который может быть пустым; тарифные возможности не зашиваются в код.

## Open Questions

- Конкретные коммерческие тарифы, trial и free limits — отдельное продуктовое решение Карины; PRD определяет механизм, но не значения.
- Окончательная граница Знаний и файлов: один самостоятельный runtime или Knowledge product + общий tenant-scoped file service.

## Validation

- 2026-09-23 16:59 UTC+5 — Дмитрий подтвердил PRD и technical design.
- Публичный signup входит в первый релиз; закрытая beta не является обязательным этапом.
- Tasks — первый доменный модуль; Knowledge/Files идут следующим отдельным срезом.

## Research Findings

- ADR-0002 уже фиксирует shared SaaS, общий домен, org-level entitlements и запрет клиентских форков.
- Текущий auth не нужно переписывать с нуля: issuer/cookies остаются, меняется источник claims и вводится активный membership.
- `User.role` и `User.modules` нельзя считать каноническими после перехода: роль относится к membership, коммерческий доступ — к organization entitlement.
- Целевая формула доступа: `effective_modules = organization_entitlements ∩ membership_module_grants`; для owner/admin membership grants могут по умолчанию покрывать все entitled modules.
- Тариф нельзя моделировать enum-значением в коде. Нужны каталог возможностей и данные назначения: plan/template может быть удобным пресетом, но канонический доступ организации задаётся набором entitlements и limits.
- JWT является снимком прав; чувствительные операции должны проверять актуальный membership/entitlement в БД, а изменение прав должно быстро инвалидировать или обновлять сессию.
- Пароль не является небезопасным сам по себе: текущий bcrypt и rate limit можно сохранить, добавив verification, reset, session revocation и защиту от утечки существования email.
- Passwordless-код/magic link переносит безопасность на почтовый ящик и доступность почтовой доставки; его не следует делать единственным способом входа.
- Identity должна быть отделена от способа входа: одна запись `User` может иметь password credential и несколько external identities (`yandex`, `vk`), не создавая дубликаты пользователей.

### Полный tenant/auth аудит текущего Office

- `Deals` и `PlatformSite` уже фильтруют данные по `org_id`; Sites имеет эталонные cross-tenant тесты.
- `Knowledge` (`Counterparty`, `Project`, `Resource`, `Access`), файлы и теги не имеют `org_id`; UUID lookup через `db.get()` создаёт cross-tenant IDOR при открытии модуля внешним org.
- Users API глобально перечисляет/изменяет пользователей и при создании жёстко пишет `org_id="wcb"`.
- Audit API не фильтрует события по org.
- Finance, Partner Leads, SMTP/notifications и audit используют fail-open fallback `or "wcb"`; его нужно убрать из request paths.
- WCB Beget/Reg.ru/Yandex/Knowledge являются внутренним ops-контуром и не должны автоматически становиться SaaS-модулями.
- Modules catalog сейчас один YAML на процесс; в SaaS YAML может быть каталогом/шаблоном, но фактические entitlements должны храниться в БД.
- Web middleware проверяет только наличие cookie; silent refresh не реализован.
- JWT `jti` не хранится; logout, password reset и отзыв membership не инвалидируют существующий refresh token.
- Кросс-тенантные интеграционные тесты сейчас есть только у Sites.

### Уточнение фактических и целевых границ модулей

| Область | Фактически сейчас | Целевая граница |
|---------|-------------------|-----------------|
| Tasks / Задачи | UI встроен в Office shell, данные и HTTP API живут в отдельном Tasks service | Самостоятельный модуль, первый продуктовый приоритет |
| Content Hub | Самостоятельный сервис/продукт | Остаётся отдельным sellable module; Office только auth/tenant/entitlements/navigation |
| Sites | Самостоятельный продукт в разработке | Отдельный sellable module, не стартовая основа перехода |
| Deals | Ранняя наработка внутри Office API/UI | Поздний модуль, не опора первого SaaS-релиза |
| Knowledge / Знания | API, ORM-модели и данные сейчас находятся внутри Office API/DB | Выделить в самостоятельный продуктовый модуль; до выделения нельзя считать tenant-safe |
| Files | Сейчас модели/API/storage находятся в Office и тесно связаны с Knowledge entities | Выделить tenant-scoped границу; решение «в Knowledge или общий file service» требует фиксации |
| Users / роли / организации | Сейчас находятся в Office и смешаны в `User` | Остаются control plane Office, не самостоятельным sellable module; UI управления командой может выглядеть как отдельный раздел |
| Finance / WCB integrations | Внутри Office, завязаны на WCB credentials | `internal_only`, недоступны внешним org |

Важно: «самостоятельный модуль» — продуктовая и runtime-граница. Наличие отдельного пункта меню не означает отдельный сервис; текущие Knowledge/Files физически ещё являются частью Office.

### Внешние рекомендации

- OWASP Multi-Tenant Security: tenant context должен происходить из проверенной server-side identity и активного membership; пустой tenant context обязан завершаться fail-closed.
- OWASP Email Verification/Forgot Password: verification/reset token одноразовый, короткоживущий, хранится только в виде hash; ответы не раскрывают существование email.
- OWASP ASVS 5 Session Management: logout, password/credential change и отзыв membership должны реально инвалидировать серверную сессию; пользователь должен уметь завершить остальные сессии.
- Общий SaaS-паттерн: глобальный `User` → явный `OrganizationMembership` → выбранная active org → новый tenant-scoped token/session.
- Для PostgreSQL возможна defense-in-depth через RLS с transaction-local tenant context; основной application scope всё равно обязателен и покрывается тестами.

Источники:

- https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet
- https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x16-V7-Session-Management.md
- https://workos.com/blog/developers-guide-saas-multi-tenant-architecture

## Разбор созвона с Кариной и командой от 2026-09-23

Источник: полный транскрипт часового созвона; исходное саммари находилось в разговоре Cursor «VPN server resource usage».

### Зафиксированные направления

- Основной путь — единый SaaS с общим шаблоном; коробка/свой сервер остаётся дорогим отдельным сценарием.
- Tasks — входной продукт и ближайший приоритет.
- Нужны организации/клиенты, их подписки, подключённые возможности и сроки.
- На первом этапе счета и продление могут вести менеджеры вручную; автоматическая оплата — позже.
- Нужно подключить два реальных пилота, чтобы проверить продукт на внешних организациях.
- Ближайшая прикладная потребность Tasks — напоминания по дедлайнам, включая потенциальный Telegram-канал.
- Нужен понятный onboarding/help внутри продукта.

### Гипотезы, а не утверждённые требования

- Постоянный бесплатный Tasks до 5 пользователей.
- Платность уведомлений, триггеров и Telegram-напоминаний.
- Голосовая постановка задач.
- AI-анализ рабочих чатов и автоматическое предложение задач.
- Геймификация/«тамагочи».
- Аналитика каналов, Farpost и автопостинг как состав Office.
- Конкретные цены и границы тарифов.

Эти пункты нельзя зашивать в schema или код до продуктовой проверки. Они оформляются как каталог capabilities, experiments и configurable offerings.

### Противоречия и риски

- Формулировка «всё в одной программе» не требует монолита: единый Office shell может объединять независимые runtimes Tasks, Hub, Knowledge и Sites.
- Желание посадить двух клиентов «сейчас» конфликтует с глобальными WCB-данными и незавершённой tenant isolation. Внешнего клиента нельзя пускать в текущий production tenant `wcb`.
- «Биллинг» на созвоне означает одновременно внутренний реестр подписок и автоматическую оплату. Это два разных этапа: subscription administration сначала, payment automation позже.
- Бесплатный тариф обсуждался как ориентир рынка, но Карина отдельно взяла задачу определить его состав. Поэтому permanent free tier пока не является утверждённым.
- Уникальные функции конкретного клиента нельзя превращать в форк; сначала capability/config/module triage по ADR-0002.

### Рекомендуемый вывод из разговора

Не открывать публичную регистрацию сразу. Сначала запустить **закрытую multi-tenant beta на двух design partners**:

1. Общая SaaS-архитектура и отдельные org, без клиентских форков.
2. Создание org и выдача entitlements вручную через platform admin.
3. Tasks как первый подключаемый модуль.
4. Ручные счета и статусы подписок.
5. Сбор usage/feedback по базовым задачам и уведомлениям.
6. После определения free/paid boundary — включение self-service signup и default signup offering.

Так проверяется продуктовая гипотеза без преждевременного биллинга и без размещения клиентов в WCB tenant.

## Product Rollout Options

### Product Option 1: сразу публичный freemium

- Открытая регистрация, постоянный бесплатный Tasks, платные capabilities/modules.
- Плюсы: низкий порог входа, соответствует первоначальной формулировке Карины.
- Минусы: до определения paid value создаёт поддержку и инфраструктурные расходы без понятной конверсии; требует сразу завершить abuse protection, email delivery и lifecycle удаления.

### Product Option 2: закрытая beta → freemium

- Два design partners создаются вручную в общей multi-tenant системе; offerings и подписки назначаются platform admin. Публичная регистрация включается после проверки продукта.
- Плюсы: быстрее получить реальные данные, не фиксировать сырой тариф, безопасно проверить tenancy и поддержку.
- Минусы: временно отсутствует self-service growth; требуется ручная работа менеджера.

### Product Option 3: отдельный managed instance каждому пилоту

- Быстро развернуть текущий код отдельно для каждого клиента и позднее мигрировать в SaaS.
- Плюсы: сильная изоляция и быстрый обход части tenant migration.
- Минусы: создаёт разные контуры, повторные миграции и риск клиентских форков; плохо проверяет целевую SaaS-модель.

**Выбран Product Option 1: сразу публичный signup.** Решение пользователя от 2026-09-23. Чтобы не зашить неподтверждённый тариф, signup применяет изменяемый `default signup offering`; подписки и overrides сначала администрируются вручную, payment automation подключается позднее.

Закрытая beta на design partners остаётся способом rollout/наблюдения внутри публичного релиза, но не блокирует регистрацию остальных пользователей.

## Architecture Options

### Option A: минимальная эволюция `User.org_id`

- Добавить `organizations`, сохранить один `org_id`, `role` и `modules` прямо в `users`.
- Плюсы: наименьшая миграция, быстрый первый запуск.
- Минусы: пользователь не может состоять в нескольких org; смешиваются identity, membership и коммерческие права; следующая миграция неизбежна.

### Option B: Organization + Membership + Entitlements в общей БД

- Глобальный `users`, отдельные `organizations`, `organization_memberships`, `organization_entitlements`; server-authoritative session и JWT содержат активную org.
- Плюсы: корректная SaaS-модель, поддержка нескольких org, чистое разделение ролей и подписки, один shared deploy.
- Минусы: больше миграционной работы; требуется механизм выбора active org, управляемые schema migrations и обновление auth contract.

### Option C: отдельная БД/инстанс на организацию

- Provisioning создаёт отдельный deployment/database.
- Плюсы: сильная физическая изоляция, удобно для enterprise/коробки.
- Минусы: не подходит для дешёвого freemium/self-service; дорогие эксплуатация, обновления и мониторинг.

**Выбран вариант B** как основной SaaS: он единственный одновременно поддерживает согласованные multi-org, composable entitlements и shared deployment. Option C остаётся будущим каналом managed/box, не архитектурой публичной регистрации.

### Изоляция данных внутри варианта B

- Application layer: обязательный `TenantContext`, tenant-scoped repository/service API и запрет lookup только по UUID.
- Database layer: `org_id NOT NULL`, составные unique/index constraints; PostgreSQL RLS внедряется после backfill как defense-in-depth для tenant-owned таблиц.
- Storage/background layer: org prefix для файлов, org context в jobs/outbox/cache keys/audit.
- WCB-only legacy: explicit internal entitlement + deny external org; никакого fallback на `wcb`.

## Follow-up (2026-09-25) — после Slice 8 canary

### UX / signup+login (зафиксировано, не в текущем срезе)

1. Дизайн signup = дизайн login; предпочтительно одна страница с переключателем «вход / регистрация».
2. Ранняя проверка занятости: email и название организации (и slug) до/при submit, а не только после verify.
   - 2026-09-25: signup больше не врёт «проверьте почту» при занятом email — `409` с текстом войти и создать org в профиле; занятый slug org — тоже `409`.
   - Новая org для существующего User: после логина экран `/select-org` (список + создать), не профиль.
3. Улучшить визуал login по референсу старого логина Content Hub.

### Инцидент: identity SMTP шёл с личной почты

- Slice 8 locked decision «тот же fallback, что mailings» на проде резолвился в `secrets/mailru/credentials.local.json` → профиль `personal` (`la…@mail.ru`).
- Canary/UI-smoke слали verify на несуществующие `@worldcashbox.ru` → Mail.ru bounce «user not found» на личный ящик.
- **Сделано сразу:** `AUTH_SIGNUP_ENABLED=false` на prod (форма снова закрыта).
- **2026-10-09:** identity/mailings переведены на `worldcashbox24@mail.ru` (тот же ящик, что digital-формы). **Долг:** заменить этот ящик на нормальный продуктовый везде — см. `.worldcash/AGENTS.md` § «Долг: почта worldcashbox24@mail.ru».
- **Правило дальше:** transactional identity (signup / reset / invite) только с **выделенного** ящика продукта (`noreply@…` / `office@…`), явные `MAIL_SMTP_*` (или отдельный non-personal профиль). Запрет fallback на `personal` / домашний `~/.secrets/mailru` для identity.
- Mailings (рассылки org) и identity — разные контуры; не смешивать.
