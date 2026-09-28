# Auth contract — WCB Office issuer

Issuer: `PUBLIC_URL` (prod: `https://office.worldcashbox.ru`)

## Cookies (SSO на `*.worldcashbox.ru`)

| Cookie | Назначение |
|--------|------------|
| `wcb_access` | Access JWT, httpOnly, `Domain=.worldcashbox.ru`, SameSite=Lax |
| `wcb_refresh` | Refresh JWT, httpOnly, тот же domain |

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
  "modules": ["knowledge", "board", "content", "analytics", "site", "sites", "chat"],
  "iss": "https://office.worldcashbox.ru",
  "aud": ["office", "hub", "tasks", "site", "sites", "chat"],
  "type": "access",
  "exp": 0,
  "iat": 0,
  "jti": "uuid"
}
```

Подпись: HS256, секрет `OFFICE_JWT_SECRET` (один и тот же в Office, Hub, Tasks, site admin, Sites CMS).

### Modules gate

Каждое приложение пускает только при наличии своего id в `modules`:

| App | module id |
|-----|-----------|
| Office База | `knowledge` |
| Office Аналитика | `analytics` |
| Content Hub | `content` |
| Tasks (Задачи) | `board` |
| worldcashbox.ru/admin | `site` |
| WCB Sites CMS | `sites` |
| Site Chat | `chat` |

`site` и `sites` — разные module ids: legacy-админка vs новый Sites CMS.
Пустой список `modules` (в т.ч. в Office menu/`modules_for_user`) означает **нет модулей**, а не «все модули».
Проверка `aud` — по membership нужного audience, не по равенству полному списку issuer.

### Role vs secrets

| role | Внутри модулей | Логины/пароли в Базе |
|------|----------------|----------------------|
| `admin` | полный доступ | да |
| `manager` | рабочий доступ | нет (структура Базы без credentials) |
| `viewer` | только чтение | нет |

### Пример матрицы команды

| Кто | role | modules |
|-----|------|---------|
| Карина, Дмитрий, Иван | admin | все |
| Валерия | manager | knowledge, content, site |
| Алина, Александра, Геля | manager | knowledge |

Управление: Office UI `/users` (только admin) + API `/api/v1/users`.

## Endpoints

| Method | Path | Описание |
|--------|------|----------|
| POST | `/api/v1/auth/login` | email/password → httpOnly cookies + `{access_token,user}` (не сохранять token в localStorage) |
| POST | `/api/v1/auth/refresh` | cookie refresh → новый access |
| POST | `/api/v1/auth/logout` | clear cookies |
| GET | `/api/v1/auth/me` | текущий пользователь |
| GET | `/api/v1/auth/public-config` | iss, cookie names, audiences |
| GET/POST/PATCH/DELETE | `/api/v1/users` | управление пользователями (admin) |
| POST | `/api/v1/users/{id}/reset-password` | новый временный пароль (admin) |

## Как проверять в приложениях

1. Прочитать cookie `wcb_access` **или** `Authorization: Bearer`.
2. `jwt.verify` с `OFFICE_JWT_SECRET`, algorithm HS256.
3. Проверить `type === "access"`, `aud` содержит своё приложение (`hub` / `tasks` / `office` / `site` / `sites` / `chat`).
4. Проверить `modules` содержит нужный module id.
5. Смапить `sub` или `email` на локального пользователя; при отсутствии — создать stub или отказать.
6. Нет валидной сессии → redirect на `{OFFICE_URL}/login?next={return_url}` (абсолютный URL на `*.worldcashbox.ru` допустим).

Локальные пароли Hub/Tasks/site admin — отключены (`ALLOW_LOCAL_LOGIN` / `ALLOW_LEGACY_ADMIN_LOGIN` только с явным `=1` для экстренного доступа). Аккаунты в БД сохраняются; вход — через Office.

Seed команды: `python scripts/seed_team.py` → пароли в `secrets/team-passwords.local.json` (не в git).
