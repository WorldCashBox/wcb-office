# PRD: переход Office к multi-tenant SaaS

> Status: FINAL — approved
> Last updated: 2026-09-23 16:59 UTC+5
> Decision record: [ADR-0002](adr/0002-office-saas-product-model.md)
> Technical design: [office-saas-transition-tech.md](office-saas-transition-tech.md)

## 1. Problem Statement

Office работает как внутренний dogfood-тенант WCB. Auth, `org_id`, роли и module claims уже существуют, но identity, membership и entitlements смешаны в модели пользователя, часть данных глобальна, а signup, verification и subscription administration отсутствуют.

Нужно превратить Office в публичный shared multi-tenant SaaS:

- любой пользователь может зарегистрировать организацию;
- организация получает только подключённые ей модули и возможности;
- один пользователь может состоять в нескольких организациях;
- данные организаций строго изолированы;
- самостоятельные продукты подключаются через общий control plane;
- текущий WCB продолжает работать во время миграции.

## 2. Product Direction

Office — не монолит всех функций, а control plane и единая оболочка.

Три слоя продукта:

1. **Control plane Office:** identity, organizations, memberships, roles, entitlements, subscription administration, navigation.
2. **Самостоятельные доменные модули:** Tasks, Content Hub, Knowledge, Sites, позднее Deals и другие.
3. **Общие capabilities:** файлы/storage, notifications, email delivery, security audit и фоновые задания.

Приоритет перехода:

1. организации, memberships, роли и публичный signup;
2. Tasks как первый продуктовый модуль;
3. Knowledge и tenant-scoped files;
4. остальные sellable-модули;
5. Deals после формирования полноценного продукта.

## 3. Personas

- **Owner:** регистрирует организацию, управляет подпиской, администраторами и передачей владения.
- **Admin:** приглашает участников, назначает роли и module grants в пределах entitlements организации.
- **Manager:** работает в доступных модулях, не управляет подпиской и участниками.
- **Viewer:** получает read-only доступ в поддерживающих эту роль модулях.
- **Platform admin WCB:** управляет catalog capabilities, offerings, ручными подписками и support operations без скрытого входа в клиентские данные.

Отдельной B2C/solo-персоны нет. Организация с одним участником поддерживается обычной моделью.

## 4. Goals and Non-Goals

### Goals

- Публичная регистрация на `office.worldcashbox.ru`.
- Обязательная проверка email и безопасное восстановление пароля.
- Создание organization + owner membership одной транзакцией.
- Multi-org membership и явное переключение активной организации.
- Роли `owner / admin / manager / viewer` внутри membership.
- Composable entitlements: произвольное подключение модулей, capabilities и limits без изменения кода.
- Ручное управление subscriptions/offerings до подключения payment provider.
- Fail-closed tenant isolation во всех публично доступных путях.
- Безопасная миграция существующего `wcb`.
- Единый SSO-контракт для Tasks, Hub, Knowledge, Sites и будущих модулей.

### Non-Goals первого релиза

- Фиксированные тарифы, цены, permanent free tier или trial duration.
- Автоматическое списание, онлайн-касса и payment provider.
- Отдельная БД/deployment на каждую облачную организацию.
- Поддомены организаций и custom domains.
- Коробочная/on-prem поставка.
- Yandex ID, VK ID и обязательная MFA.
- Перенос всех WCB-only функций в клиентский продукт.
- Создание собственного identity/auth внутри каждого модуля.

## 5. Success Criteria

### Security and isolation

- 100% публичных tenant-owned endpoints имеют cross-tenant integration tests.
- Пользователь org A не читает, не изменяет и не может определить существование данных org B по известному UUID.
- Пустой/невалидный tenant context никогда не откатывается к `wcb`.
- Отзыв membership, password reset и logout инвалидируют серверную сессию не позднее 60 секунд.
- Ни один verification/reset/invitation token не хранится или не логируется открытым текстом.

### Product flows

- Новый пользователь проходит signup → verification → создает organization → попадает в Office без ручного участия WCB.
- Owner приглашает участника; тот принимает приглашение в пределах 7 дней.
- Пользователь двух организаций переключает active org без повторного ввода пароля.
- Platform admin меняет default signup offering без deploy.
- Изменение entitlement отражается в Office и подключённых модулях не позднее 60 секунд.

### Migration

- Все существующие пользователи/данные WCB привязаны к organization `wcb`.
- Текущий Office и SSO модулей сохраняют рабочий вход во время expand/backfill/cutover.
- Откат auth context на старый read path возможен до contract phase.

## 6. Scope

### In Scope

- Global User и credentials/external identity extension point.
- Organization и lifecycle `active / suspended / pending_deletion / deleted`.
- OrganizationMembership и active organization.
- Owner transfer и защита последнего owner.
- Email verification, forgot/reset password.
- Invitations: 7 дней, revoke/resend, существующий и новый пользователь.
- Server-authoritative sessions, rotation/revocation и «выйти со всех устройств».
- Capability catalog, offerings, subscriptions, entitlements и limits.
- Default signup offering, допускающий пустой набор возможностей.
- Platform admin UI/API для ручного subscription administration.
- Tenant-aware module navigation.
- Миграция WCB и security hardening.
- Контракт интеграции первого внешнего модуля Tasks.
- Подготовка Knowledge/Files к самостоятельной tenant-safe границе.
- 30-дневный grace period удаления организации.

### Out of Scope

- Реализация конкретных цен и маркетинговых названий тарифов.
- Автоматическая оплата.
- Custom branding/domains.
- Полноценный общий диск как отдельный продукт.
- Публичный запуск Deals или Sites.
- AI, voice tasks, gamification, messenger analytics и Farpost — отдельные продуктовые гипотезы.

## 7. Functional Requirements

### FR-1 Registration and identity

- Signup принимает email, password, имя и обязательное название организации.
- Ответ signup не раскрывает, существует ли email.
- Email подтверждается одноразовым expiring token до активации организации.
- После verification атомарно создаются active organization, owner membership, subscription и entitlements из текущего default signup offering.
- Email глобально уникален; один User используется во всех его memberships.
- Password baseline v1 сохраняется; модель допускает будущие external identities.

### FR-2 Organizations and memberships

- Пользователь видит список только своих active memberships.
- Active org выбирается явно; при одной org выбор выполняется автоматически.
- Переключение org создаёт новый tenant-scoped session/token.
- Owner может переименовать org, передать владение, начать удаление и восстановить org в grace period.
- Последний owner не может выйти, быть удалён или понижен без передачи владения.
- Owner/admin может приглашать, блокировать и менять роли участников.

### FR-3 Invitations

- Invitation привязано к org, email, роли и optional module grants.
- Срок действия — 7 дней; token одноразовый и хранится как hash.
- Owner/admin может revoke/resend.
- Существующий verified User принимает membership после входа.
- Новый пользователь сначала создаёт и подтверждает identity, затем принимает membership.

### FR-4 Entitlements and subscriptions

- Capability catalog поддерживает типы `module`, `feature`, `limit`.
- Offering — изменяемый шаблон capabilities; не является источником истины после назначения.
- Subscription связывает org с offering/status/period, но допускает per-org overrides.
- Канонический доступ хранится в organization entitlements и limits.
- Effective modules вычисляются как `organization entitlements ∩ membership grants`.
- Owner/admin по умолчанию получает все entitled modules; ограничения пользователя задаются membership grants.
- Никакие тарифные названия или наборы не зашиваются в backend/frontend enum.

### FR-5 Sessions and authorization

- Access JWT содержит active `org_id`, membership role, effective modules, `session_id`, issuer и audiences.
- Refresh credential связан с серверной session record и ротируется.
- Каждый API request перепроверяет active membership и status org/session.
- Sensitive operations требуют свежей re-authentication.
- Logout, logout-all, password reset, membership revoke и owner security changes отзывают подходящие sessions.

### FR-6 Tenant isolation

- Tenant context происходит только из проверенной session/membership.
- `org_id` из URL/body/header не считается авторизацией.
- Все tenant-owned rows имеют non-null `org_id` или доказуемую parent ownership.
- Файлы имеют owning org и storage key с org prefix.
- Background jobs, cache keys, audit и notifications несут org context.
- Чужая сущность возвращает `404`; отсутствие entitlement — `403`.

### FR-7 Module boundaries

- Office выдаёт auth/tenant/entitlements и navigation, но не становится владельцем доменной логики Tasks/Hub/Knowledge/Sites.
- Tasks сохраняет собственный runtime/data ownership и принимает Office token contract.
- Content Hub остаётся самостоятельным sellable module.
- Knowledge выделяется поэтапно: сначала tenant boundary внутри текущего кода, затем отдельный runtime без смены пользовательского URL.
- Files являются общей capability, а не отдельным sellable product.
- Finance, Partner Leads, WCB Knowledge credentials, Beget/Reg.ru/Yandex ops остаются `internal_only`.

### FR-8 Organization deletion

- Delete переводит org в `pending_deletion`, блокирует рабочий доступ и запускает 30-дневный grace period.
- Owner может восстановить org до срока.
- По окончании срока выполняется проверяемое удаление/анонимизация согласно retention policy.
- Экспорт данных проектируется как extension point; точный формат определяется privacy/compliance срезом.

### FR-9 Operations and support

- Platform admin назначает offering/subscription/overrides без deploy.
- Support access к клиентским данным отсутствует по умолчанию и требует отдельного audited consent flow в будущем.
- Все auth, membership, entitlement и lifecycle changes аудитируются без секретов.

## 8. User Flows

### Public signup

1. Пользователь вводит identity и название компании.
2. Получает нейтральный ответ и письмо verification.
3. Подтверждает email.
4. Система одной транзакцией создаёт org, owner membership, subscription и default entitlements.
5. Пользователь входит в Office и видит только доступные модули.

### Invite

1. Owner/admin задаёт email, роль и module grants.
2. Получатель открывает invitation.
3. Existing user входит; новый — регистрируется и подтверждает email.
4. Membership активируется, invitation становится consumed.

### Organization switch

1. Пользователь выбирает другую org.
2. Backend проверяет active membership.
3. Текущая active session заменяется token/session context новой org.
4. Shell очищает org-scoped caches и повторно загружает navigation/data.

### Manual subscription change

1. Platform admin выбирает org и offering/overrides.
2. Backend обновляет subscription + entitlements транзакционно.
3. Связанные sessions инвалидируются/обновляются.
4. Изменения появляются в shell и модулях не позднее 60 секунд.

## 9. Rollout Plan

1. **Migration foundation:** Alembic, additive tables, WCB backfill.
2. **Authorization foundation:** memberships, sessions, active org, fail-closed context.
3. **Isolation gate:** users/audit/module APIs и все публичные data paths; блок WCB-only routes для external org.
4. **Identity:** verification, reset, invitations.
5. **Entitlements:** catalog, offerings, subscriptions, admin UI, default signup offering.
6. **Tasks contract:** tenant-scoped SSO/provisioning and end-to-end tests.
7. **Public signup:** rate limits, mail reliability, lifecycle and monitoring.
8. **Knowledge/Files:** tenant boundary, tests, затем физическое выделение.
9. **Billing automation:** отдельный PRD после утверждения коммерческих тарифов.

Каждый этап имеет отдельный rollout gate и не включает несвязанные продуктовые функции.

## 10. Launch Gates

Публичный signup нельзя включать, пока:

- WCB migration/backfill не проверен;
- active membership проверяется на каждом request;
- WCB-only routes deny external org;
- Tasks и shell проходят cross-tenant E2E;
- verification/reset/invitation email доставляются и rate-limited;
- session revocation работает;
- default signup offering явно настроен;
- backup и rollback миграции протестированы.
