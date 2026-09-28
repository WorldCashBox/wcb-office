# Technical Design: переход Office к multi-tenant SaaS

> Status: FINAL — approved
> Last updated: 2026-09-23 16:59 UTC+5
> Product requirements: [office-saas-transition-prd.md](office-saas-transition-prd.md)

## 1. Architecture Decision

Выбран shared PostgreSQL multi-tenant подход:

- global identity;
- explicit Organization и Membership;
- tenant-scoped server session;
- organization entitlements;
- application-level tenant repositories;
- PostgreSQL RLS как defense-in-depth после backfill;
- самостоятельные module runtimes за единым Office issuer/control plane.

### Рассмотренные варианты

| Вариант | Решение |
|---------|---------|
| Сохранить `User.org_id/role/modules` | Отклонён: не поддерживает multi-org и смешивает identity, membership, subscription |
| Organization + Membership + Entitlements в shared DB | Выбран |
| DB/deployment per organization | Оставлен для будущей коробки/enterprise, не публичного SaaS |

## 2. System Boundaries

```mermaid
flowchart LR
  Browser[Browser]
  OfficeWeb[Office shell / BFF]
  Control[Office control plane API]
  Tasks[Tasks service]
  Hub[Content Hub]
  Knowledge[Knowledge service]
  Sites[Sites service]
  Postgres[(Office PostgreSQL)]
  Mail[Transactional email]
  Storage[Object storage]

  Browser --> OfficeWeb
  OfficeWeb --> Control
  OfficeWeb --> Tasks
  OfficeWeb --> Hub
  OfficeWeb --> Knowledge
  OfficeWeb --> Sites
  Control --> Postgres
  Control --> Mail
  Knowledge --> Storage
```

Office владеет identity, organizations, memberships, sessions, subscription administration и navigation. Каждый доменный модуль владеет своей БД/схемой и принимает tenant-scoped auth contract.

## 3. Data Model

Идентификаторы новых сущностей — UUID. `org_id` в JWT и module contracts соответствует `organizations.id`, а не изменяемому slug.

### `users`

- `id`
- `email_normalized` — global unique
- `email_display`
- `password_hash`
- `email_verified_at`
- `status`: `pending_verification | active | blocked | deleted`
- profile fields
- `created_at`, `deleted_at`

После cutover `role`, `org_id`, `modules` удаляются из канонической модели. На migration period они остаются compatibility columns/read model.

### `external_identities` — extension point

- `id`, `user_id`
- `provider` (`yandex`, позднее `vk`)
- `provider_subject`
- unique `(provider, provider_subject)`

Не используется в v1 login flow, но предотвращает будущую переделку User.

### `organizations`

- `id`, `name`, optional `slug`
- `status`: `active | suspended | pending_deletion | deleted`
- `deletion_requested_at`, `delete_after`
- `created_at`, `updated_at`

### `organization_memberships`

- `id`, `organization_id`, `user_id`
- `role`: `owner | admin | manager | viewer`
- `status`: `invited | active | suspended | revoked`
- `created_at`, `revoked_at`
- unique active `(organization_id, user_id)`

Constraint/transaction guard не допускает organization без active owner.

### `membership_module_grants`

- `membership_id`
- `module_key`
- unique `(membership_id, module_key)`

Owner/admin получает все entitled modules по policy; manager/viewer — intersection с explicit grants.

### Capability and subscription model

`capabilities`:

- `key` — stable string, например `tasks`, `tasks.telegram_notifications`, `tasks.members_limit`
- `kind`: `module | feature | limit`
- metadata/display fields

`offerings` и `offering_items`:

- редактируемые шаблоны коммерческого предложения;
- один offering помечается `is_default_signup`;
- одновременно разрешён ровно один active default.

`organization_subscriptions`:

- `organization_id`, optional `offering_id`
- `status`: `active | grace | suspended | cancelled`
- `source`: `signup | manual | billing`
- period fields

`organization_entitlements`:

- `organization_id`, `capability_key`
- typed `value_json`
- `source`: `offering | override | promotion`
- optional `valid_until`
- unique `(organization_id, capability_key, source)`

Offering — только template. При назначении effective items материализуются в entitlements; изменение offering не меняет клиентов неявно.

### `sessions`

- `id`, `user_id`, `organization_id`, `membership_id`
- `refresh_token_hash`
- `status`: `active | rotated | revoked | expired`
- `expires_at`, `last_seen_at`, `revoked_at`, `revoke_reason`
- device metadata without raw secrets

Refresh token — opaque random credential, в БД хранится только hash. Rotation создаёт новый credential и инвалидирует предыдущий.

### Verification/reset/invitation

`signup_requests`:

- normalized identity/profile/org name/password hash;
- verification token hash, expiry, attempts;
- consumed timestamp.

`password_reset_tokens`:

- `user_id`, token hash, expiry, consumed timestamp.

`organization_invitations`:

- `organization_id`, normalized email, role;
- token hash, expiry (7 дней);
- inviter, status, consumed/revoked timestamps.

Raw tokens не записываются в audit/logs.

## 4. Authorization Model

```text
TenantContext =
  verified session
  + active organization
  + active membership
  + active organization subscription

effective_modules =
  entitled module capabilities
  INTERSECT
  membership grants/policy
```

Правила:

- Отсутствие любого компонента завершает запрос fail-closed.
- Client-supplied `org_id` может выбрать цель switch, но не подтверждает доступ.
- Resource lookup всегда принимает `TenantContext`; методы вида `get_by_id(id)` для tenant-owned данных запрещены.
- Чужой resource возвращает `404`; известный, но не подключённый module — `403`.
- WCB-only functionality требует explicit `internal_only` entitlement и не использует `org_id == "wcb"` как единственную проверку.

## 5. Token and Session Contract

### Access token claims

```json
{
  "sub": "user-uuid",
  "sid": "session-uuid",
  "org_id": "organization-uuid",
  "membership_id": "membership-uuid",
  "role": "owner",
  "modules": ["tasks", "knowledge"],
  "entitlements_version": 12,
  "iss": "https://office.worldcashbox.ru",
  "aud": ["office", "tasks"],
  "iat": 0,
  "exp": 0,
  "jti": "uuid"
}
```

- Access JWT короткоживущий.
- Refresh token является host-only httpOnly cookie Office.
- Модули проверяют signature, issuer, audience, expiry и tenant claims.
- Session/membership revocation проверяется через Office introspection с cache TTL не более 60 секунд.
- При entitlement change увеличивается org `entitlements_version`, связанные module access caches сбрасываются.

### Signing migration

Текущий HS256 требует общий секрет у всех модулей, поэтому любой verifier способен выпускать токены. Для публичного SaaS:

1. Office переходит на asymmetric signing (RS256) с `kid`.
2. Публикуется JWKS endpoint.
3. Модули временно принимают старый HS256 и новый RS256.
4. После миграции HS256 отключается и shared secret удаляется из модулей.

### Cookie/SSO migration

Refresh cookie не должен иметь `Domain=.worldcashbox.ru`; он становится host-only для Office. Интегрированные модули открываются через Office shell/BFF. Прямые module domains позднее используют authorization-code redirect, а не общий wildcard cookie.

State-changing cookie requests получают CSRF protection (Origin/Referer validation + CSRF token). SameSite не является единственной защитой.

## 6. API Design

### Public identity

- `POST /api/v1/signup`
- `POST /api/v1/signup/resend-verification`
- `POST /api/v1/signup/verify`
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `POST /api/v1/auth/logout-all`
- `POST /api/v1/auth/forgot-password`
- `POST /api/v1/auth/reset-password`
- `GET /api/v1/auth/sessions`
- `DELETE /api/v1/auth/sessions/{session_id}`

Signup/reset/resend всегда возвращают нейтральные ответы и имеют distributed rate limiting.

### Organizations

- `GET /api/v1/organizations`
- `POST /api/v1/organizations`
- `GET /api/v1/organizations/current`
- `PATCH /api/v1/organizations/current`
- `POST /api/v1/organizations/{id}/switch`
- `POST /api/v1/organizations/current/transfer-ownership`
- `DELETE /api/v1/organizations/current`
- `POST /api/v1/organizations/{id}/restore`

### Memberships and invitations

- `GET /api/v1/organizations/current/members`
- `PATCH /api/v1/organizations/current/members/{membership_id}`
- `DELETE /api/v1/organizations/current/members/{membership_id}`
- `POST /api/v1/organizations/current/invitations`
- `POST /api/v1/organizations/current/invitations/{id}/resend`
- `DELETE /api/v1/organizations/current/invitations/{id}`
- `POST /api/v1/invitations/{token}/accept`

### Entitlements

Client:

- `GET /api/v1/entitlements/current`
- `GET /api/v1/modules`

Platform admin:

- capability/offerings CRUD;
- set default signup offering;
- assign/update subscription;
- set/remove org overrides.

Platform-admin endpoints используют отдельное platform role/permission, не tenant `owner`.

### Internal module contract

- `POST /api/v1/internal/auth/introspect`
- `GET /api/v1/internal/organizations/{id}/entitlements`
- provisioning events/outbox: org created, membership changed, entitlement changed, org suspended/deleted.

Internal endpoints требуют service authentication и private/loopback network exposure, не публичный unauthenticated listener.

## 7. Main Data Flows

### Signup

1. Validate/normalize input; create `signup_request`.
2. Send single-use verification token.
3. Verify token and lock request.
4. Transaction: create/activate User → Organization → owner Membership → Subscription → materialized Entitlements.
5. Create tenant-scoped Session and set host-only cookies.
6. Write outbox events after commit.

Повтор verification идемпотентен и не создаёт вторую org.

### Organization switch

1. Receive target org id.
2. Query active membership by `(user_id, target_org_id)`.
3. Resolve role/effective modules.
4. Create replacement org-scoped session, revoke previous current session.
5. Rotate cookies and clear frontend org-scoped caches.

### Entitlement update

1. Platform admin updates subscription/overrides in one transaction.
2. Recompute materialized effective entitlements and increment version.
3. Audit and publish outbox event.
4. Module projections/caches refresh.
5. Sessions lose removed modules within 60 seconds; UI reloads navigation.

## 8. Tenant Isolation Implementation

### Application layer

- Introduce `AuthContext`/`TenantContext` dependency instead of returning bare `User`.
- Repository/service signatures require `org_id`.
- Static checks/review rule prohibit tenant-owned `db.get(Model, id)`.
- Child records are authorized through tenant-owned parent or receive explicit `org_id`.

### Database layer

- Add `org_id NOT NULL` and indexes to productized tenant tables.
- Unique constraints include `org_id`.
- After backfill, enable RLS policies using transaction-local `app.current_org_id`.
- Every pooled transaction sets context with `SET LOCAL`; connection reuse tests ensure no leakage.
- Platform migrations/jobs use explicit privileged role, never normal app role.

### Storage/background processing

- Storage keys: `{org_id}/{module}/{object_id}/{version}`.
- Job payloads include org and are re-authorized at execution.
- Cache/idempotency keys include org.
- Audit events include org; security events without org are explicitly platform-scoped, never defaulted to WCB.

## 9. Module Transition

### Tasks — first module

- Audit Tasks service separately before public enablement.
- Replace any local tenant/user authority with Office claims/local projection.
- Provision org/membership changes through events or idempotent sync.
- End-to-end tests cover two organizations and known foreign IDs.

### Knowledge and Files

Phase 1 inside current Office code:

- add org ownership to Knowledge roots, files and tags;
- tenant-scope all APIs;
- move secrets/WCB ops knowledge behind `internal_only`;
- add cross-tenant tests.

Phase 2 extraction:

- establish separate Knowledge runtime/DB;
- preserve Office route `/knowledge`;
- Files remain a shared capability with explicit owning org/module/entity;
- migrate data through verified export/import with counts and checksums.

### Internal-only modules

Finance, Partner Leads, Beget/Reg.ru/Yandex operations and WCB credentials remain unavailable to external orgs. They require explicit WCB internal entitlement and separate navigation.

## 10. Migration Plan

### Slice 0 — migration infrastructure

- Add Alembic; stop treating `create_all()` as production migration.
- Baseline current schema.
- Add backup/restore procedure and disposable PostgreSQL migration CI.

### Slice 1 — additive control-plane schema

- Create organizations, memberships, sessions, capabilities, offerings, subscriptions, entitlements and token tables.
- No behavior change.

### Slice 2 — WCB backfill

- Create organization `wcb`.
- Convert every current user into membership preserving role/modules.
- Create WCB entitlements matching current access.
- Validate counts and orphan reports.

### Slice 3 — dual-read auth

- Build `TenantContext`.
- Behind feature flag, compare old `User.*` and new membership-derived claims.
- Log mismatches without changing access.

### Slice 4 — session/signing migration

- Add server sessions and opaque refresh.
- Add RS256/JWKS, dual verification in modules.
- Switch web to host-only refresh and CSRF protection.

### Slice 5 — isolation gate

- Scope Users/Audit/Modules.
- Remove `or "wcb"` from request paths.
- Deny WCB-only routes for external org.
- Complete Tasks tenant audit and E2E.

### Slice 6 — identity lifecycle

- Signup, verification, reset, invitations, multi-org switching.
- Keep signup disabled by feature flag.

### Slice 7 — entitlements administration

- Platform admin offerings/subscriptions/overrides.
- Configure and verify default signup offering.

### Slice 8 — public signup

- Enable distributed rate limits, email monitoring and lifecycle jobs.
- Canary internal test org, then public enablement.
- Two design partners receive active support/observation but no code forks.

### Slice 9 — Knowledge/Files

- Tenantize in place, then extract runtime after contract stabilizes.

## 11. Rollback

- Expand migrations are additive until contract phase.
- Feature flags: new auth read, server sessions, entitlement navigation, signup.
- WCB legacy columns remain read-only compatibility data through stabilization.
- Rollback disables signup, returns auth reads to verified legacy path and preserves newly created org data.
- No destructive column removal until backup restore and rollback drills pass.
- A database backup on the same host is not sufficient protection against host loss; production cutover requires an off-host verified artifact.

## 12. Testing Strategy

### Required suites

- Unit: role/owner invariants, entitlement resolution, token hashing/expiry.
- DB integration: signup transaction, invitation races, session rotation, org deletion lifecycle.
- Cross-tenant: every CRUD and known foreign UUID.
- Auth contract: issuer/audience/signature/JWKS, old/new transition.
- Module contract: Tasks claims/introspection/provisioning.
- Browser E2E: signup, verify, login, switch org, invite, revoke, logout-all.
- Migration: production-shaped WCB snapshot on disposable PostgreSQL; counts/checksums before and after.
- RLS: missing/wrong tenant context and connection-pool reuse.

### Security acceptance

- Email enumeration tests.
- CSRF tests on state changes.
- Replay tests for verification/reset/invitation/refresh tokens.
- Revoked membership/session denied within 60 seconds in Office and Tasks.
- External org denied every `internal_only` route.
- Audit/log scan contains no passwords, raw tokens or full secret URLs.

## 13. Observability

- Metrics: signup requested/verified/failed, email delivery, login failures, session revocations, org switches, invitation conversion.
- Security alerts: rate-limit spikes, token replay, cross-tenant authorization denials.
- Structured logs include request id, user id, org id and session id, but no secret/token payload.
- Per-org support diagnostics must not expose another org’s identifiers or data.
