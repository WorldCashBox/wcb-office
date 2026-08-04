# Auth contract — WCB Office issuer

Issuer: `PUBLIC_URL` (prod: `https://office.worldcashbox.ru`)

## Cookies (SSO на `*.worldcashbox.ru`)

| Cookie | Назначение |
|--------|------------|
| `wcb_access` | Access JWT, httpOnly, `Domain=.worldcashbox.ru`, SameSite=Lax |
| `wcb_refresh` | Refresh JWT, httpOnly, тот же domain |

В dev `COOKIE_DOMAIN` пустой (host-only).

## Access JWT claims

```json
{
  "sub": "user-uuid",
  "email": "user@example.com",
  "name": "Имя",
  "role": "admin|manager|viewer",
  "org_id": "wcb",
  "modules": ["content", "board", "knowledge", "analytics"],
  "iss": "https://office.worldcashbox.ru",
  "aud": ["office", "hub", "kanban"],
  "type": "access",
  "exp": 0,
  "iat": 0,
  "jti": "uuid"
}
```

Подпись: HS256, секрет `OFFICE_JWT_SECRET` (один и тот же в Office, Hub, Kanban).

## Endpoints

| Method | Path | Описание |
|--------|------|----------|
| POST | `/api/v1/auth/login` | email/password → httpOnly cookies + `{access_token,user}` (не сохранять token в localStorage) |
| POST | `/api/v1/auth/refresh` | cookie refresh → новый access |
| POST | `/api/v1/auth/logout` | clear cookies |
| GET | `/api/v1/auth/me` | текущий пользователь |
| GET | `/api/v1/auth/public-config` | iss, cookie names, audiences |

## Как проверять в приложениях

1. Прочитать cookie `wcb_access` **или** `Authorization: Bearer`.
2. `jwt.verify` с `OFFICE_JWT_SECRET`, algorithm HS256.
3. Проверить `type === "access"`, `aud` содержит своё приложение (`hub` / `kanban` / `office`).
4. Смапить `sub` или `email` на локального пользователя; при отсутствии — создать stub или отказать.
5. Нет валидной сессии → redirect на `{OFFICE_URL}/login?next={return_url}`.

Локальные пароли Hub/Kanban — fallback на переходный период, затем выключить.
