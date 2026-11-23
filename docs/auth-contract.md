# Auth contract — WCB Office issuer

Issuer: `PUBLIC_URL` (prod: `https://office.worldcashbox.ru`)

## Cookies (SSO на `*.worldcashbox.ru`)

| Cookie | Назначение |
|--------|------------|
| `wcb_access` | Access JWT, httpOnly, `Domain=.worldcashbox.ru`, SameSite=Lax |
| `wcb_refresh` | Opaque refresh (when `AUTH_SERVER_SESSIONS=true`) or refresh JWT (flag off), httpOnly, тот же domain |

В dev `COOKIE_DOMAIN` пустой (host-only).

**Демо** (`DEMO_MODE`, `office.demo.worldcashbox.ru`): отдельные имена `wcb_demo_access` / `wcb_demo_refresh`, host-only cookie (`COOKIE_DOMAIN` пустой), свой `OFFICE_JWT_SECRET` и БД. Prod SSO cookie на `.worldcashbox.ru` на демо не используется и не перезаписывается.

## Access JWT claims

```json
{
  "sub": "user-uuid",
  "email": "user@example.com",
  "name": "Имя",
  "role": "admin|manager|viewer",
  "org_id": "wcb",
  "modules": ["knowledge", "board", "content", "analytics", "sites", "chat"],
  "iss": "https://office.worldcashbox.ru",
  "aud": ["office", "hub", "tasks", "sites", "chat"],
  "type": "access",
  "sid": "session-uuid",
  "exp": 0,
  "iat": 0,
  "jti": "uuid"
}
```

Подпись: HS256, секрет `OFFICE_JWT_SECRET` (один и тот же в Office, Hub, Tasks, site admin, Sites CMS).

`sid` присутствует, когда `AUTH_SERVER_SESSIONS=true` (привязка к строке `sessions`). Algorithm / audiences / cookie names **не менять**.

### Modules gate

Каждое приложение пускает только при наличии своего id в `modules`:

| App | module id |
|-----|-----------|
| Office База | `knowledge` |
| Office Аналитика | `analytics` |
| Content Hub | `content` |
| Tasks (Задачи) | `board` |
| WCB Sites CMS | `sites` |
| Site Chat | `chat` |

Legacy module id `site` (worldcashbox.ru/admin) **retired**: grants must use `sites` only; Sites CMS rejects `site`.
Пустой список `modules` (в т.ч. в Office menu/`modules_for_user`) означает **нет модулей**, а не «все модули».
Проверка `aud` — по membership нужного audience, не по равенству полному списку issuer.

**Content visibility:** `tenant_gates` + catalog. `content` в JWT для `wcb` и pilot `msa-auto`/`org` при явном grant. Dashboard `/modules` и sidebar используют согласованное правило: pilot exception для sku=`internal_only` только у `content`. knowledge/chat/analytics/mailings остаются internal_only без pilot.

### Role vs secrets

| role | Внутри модулей | Логины/пароли в Базе |
|------|----------------|----------------------|
| `admin` | полный доступ | да |
| `manager` | рабочий доступ | нет (структура Базы без credentials) |
| `viewer` | только чтение | нет |

## Server sessions (opaque refresh)

При `AUTH_SERVER_SESSIONS=true`:

- Refresh cookie — opaque random; в БД хранится только SHA-256 hash (`sessions.refresh_token_hash`).
- Rotation атомарна (compare-and-update `active` → `rotated`); параллельный refresh с тем же opaque даёт ровно одну active replacement, второй запрос — 401.
- `logout-all` отзывает **все** active sessions пользователя. `switch_org` отзывает только сессию текущего устройства: другие устройства (телефон и компьютер) остаются в своей организации.
- `logout` отзывает session по refresh cookie.
- **Контекст устройства:** org, role и modules для запроса берутся из `sessions.organization_id` и membership этой сессии (`app/session_context.py`), а не из общей строки `users`. `User.org_id/role/modules` — организация по умолчанию для нового входа; при `sid` они подменяются на время запроса и в БД не пишутся. Sid-less access (grace) по-прежнему читает строку `users`.

При `AUTH_SERVER_SESSIONS=false`: refresh остаётся JWT; таблица sessions не пишется (совместимый dev режим).

### Access revocation / sid enforcement

Флаги и production rollout:

| Env | Default | Смысл |
|-----|---------|--------|
| `AUTH_SERVER_SESSIONS` | false locally; **true in production** | opaque refresh + sid в access |
| `AUTH_ALLOW_LEGACY_REFRESH` | false | временно обменивает ещё действующие JWT refresh cookies при включении серверных сессий |
| `AUTH_ENFORCE_ACCESS_SESSION` | **false** | access JWT с `sid` сверяется с active Session + membership/org |
| `AUTH_ALLOW_SIDLESS_ACCESS` | **true** | migration grace: sid-less access принимается при enforce=on |

Rollout Office → Hub:

1. Deploy Office, Hub and Sites clients that can refresh the Office cookie; then enable `AUTH_SERVER_SESSIONS=true`.
   Set `AUTH_ALLOW_LEGACY_REFRESH=true` during migration so a still-valid JWT refresh cookie is exchanged
   once for an opaque server session. The old JWT hash is stored as rotated, so concurrent reuse cannot
   create duplicate sessions. After the seven-day legacy refresh lifetime, set it to false.
2. Integrator enables `AUTH_ENFORCE_ACCESS_SESSION=true` on Office after Hub is ready to call
   `GET /api/v1/auth/session-context`.
3. Hub включает `OFFICE_SESSION_CHECK_ENABLED=true` (S2S check; timeout `OFFICE_SESSION_CHECK_TIMEOUT_SEC`, default 2.5s).
4. После окна миграции: `AUTH_ALLOW_LEGACY_REFRESH=false`; `AUTH_ALLOW_SIDLESS_ACCESS=false` applies only
   after access-session enforcement is enabled and its own migration window ends.

Rollback: выключить `AUTH_ENFORCE_ACCESS_SESSION` / `OFFICE_SESSION_CHECK_ENABLED` — старый access снова принимается до exp (как до enforcement). Opaque refresh остаётся.

**Consumers Tasks / Sites / Chat:** пока они проверяют только локальную подпись JWT без sid/session-context, **отзыв access до exp на них не действует**. Матрица совместимости входа ≠ матрица отзыва. Не заявлять их исправленными без consumer-side verifier.

## Cross-origin CSRF / CORS

При `AUTH_SERVER_SESSIONS=true` cookie mutations требуют **точный Origin** (`scheme://host[:port]`):

- **Обязателен Origin.** Missing / `null` / opaque → 403. Referer **не** спасает плохой Origin.
- **Login / signup / switch-org / reset-password / org create / invite accept:** только Origins Office (`PUBLIC_URL` + matching `CORS_ORIGINS` host). Hub Origin **запрещён**.
- **Refresh / logout / logout-all:** Office + exact list `COOKIE_CSRF_EXTRA_ORIGINS` (например `https://hub.worldcashbox.ru,https://sites.worldcashbox.ru`). Без wildcard `*.worldcashbox.ru`.

Credentialed CORS — exact origins из `CORS_ORIGINS` (+ integrator добавляет Hub origin). Без `*`.

Hub browser refresh: credentialed `POST {OFFICE_URL}/api/v1/auth/refresh` с Origin=Hub (должен быть в extra list).

## Endpoints

| Method | Path | Описание |
|--------|------|----------|
| POST | `/api/v1/auth/login` | email/password → httpOnly cookies + `{access_token,user}` (не сохранять token в localStorage) |
| POST | `/api/v1/auth/refresh` | cookie refresh → новый access (+ opaque refresh rotation) |
| POST | `/api/v1/auth/logout` | revoke session + clear cookies |
| POST | `/api/v1/auth/logout-all` | revoke all user sessions |
| GET | `/api/v1/auth/me` | текущий пользователь |
| GET | `/api/v1/auth/session-context` | read-only authoritative context для Hub S2S (`sub`, `email`, `org_id`, `role`, `modules`, `content_granted`, `sid`) |
| GET | `/api/v1/auth/public-config` | iss, cookie names, audiences |
| GET/POST/PATCH/DELETE | `/api/v1/users` | управление пользователями (admin) |
| POST | `/api/v1/users/{id}/reset-password` | новый временный пароль (admin) |

## Как проверять в приложениях

1. Прочитать cookie `wcb_access` **или** `Authorization: Bearer`.
2. `jwt.verify` с `OFFICE_JWT_SECRET`, algorithm HS256.
3. Проверить `type === "access"`, `aud` содержит своё приложение (`hub` / `tasks` / `office` / `site` / `sites` / `chat`).
4. Проверить `modules` содержит нужный module id.
5. При `AUTH_ENFORCE_ACCESS_SESSION`: проверить `sid` ↔ active Session (или звать Office `session-context`).
6. Смапить `sub` или `email` на локального пользователя; при отсутствии — создать stub или отказать. **Не** перепривязывать global local user.org на каждый SSO request: request-scoped org.
7. Нет валидной сессии → redirect на `{OFFICE_URL}/login?next={return_url}` (полный Hub origin+path+query+hash; Office path+query). Cookie existence ≠ сессия.

Локальные пароли Hub/Tasks/site admin — отключены (`ALLOW_LOCAL_LOGIN` / `ALLOW_LEGACY_ADMIN_LOGIN` только с явным `=1` для экстренного доступа). Аккаунты в БД сохраняются; вход — через Office.

### Hub specifics

- `ALLOW_LOCAL_LOGIN=false` отвергает независимые Hub JWT (не только `/login`).
- Office cookie предпочтительнее stale `localStorage` Bearer.
- `POST /auth/office-exchange` сохраняет shape `{access_token}`, но возвращает **Office-bound** access (проверяется при каждом использовании), а не Hub JWT, переживший logout.
- Hub `POST /auth/logout` вызывает Office logout (credentialed) и чистит cookies; 503 если Office недоступен (не silent local-only clear как «успешный отзыв»).
- Web transport: single-flight refresh, max one retry; FormData/headers/body сохраняются; 403/503 не делают mute logout loop. При смене user/org после refresh — typed `session_context_changed` (мутацию не повторять).
- Экспорт для EDITOR: `getConfirmedSessionContext()` / `subscribeSessionContext(listener)` → `{ userKey, orgKey } | null`.

### Integrator env (non-secret defaults to set — not applied in this lane)

Office:

```
COOKIE_CSRF_EXTRA_ORIGINS=https://hub.worldcashbox.ru,https://sites.worldcashbox.ru
CORS_ORIGINS=https://office.worldcashbox.ru,https://hub.worldcashbox.ru,https://sites.worldcashbox.ru
AUTH_ENFORCE_ACCESS_SESSION=true   # after Hub ready
AUTH_ALLOW_SIDLESS_ACCESS=false    # after migration window
```

Hub:

```
OFFICE_SESSION_CHECK_ENABLED=true
OFFICE_SESSION_CHECK_TIMEOUT_SEC=2.5
OFFICE_URL=https://office.worldcashbox.ru
ALLOW_LOCAL_LOGIN=false
```

Seed команды: `python scripts/seed_team.py` → пароли в `secrets/team-passwords.local.json` (не в git).
