# Состояние сервера (мониторинг инфраструктуры)

Мини-модуль Office: сервер присылает подписанные факты мониторинга (`wcb-alert`, `wcb-watch`),
Office хранит их, показывает администраторам страницей `/infra` и рассылает уведомления
через обычный механизм уведомлений (колокольчик; Notify и Telegram — когда Notify настроен).

```
сервер: wcb-alert / wcb-watch → deploy/infra/wcb-alert-office → POST /api/v1/infra/{events,report}
  → Office (таблицы infra_events, infra_snapshots) → notifications.create_for_admins → Notify → Telegram
```

## Кто видит

Только администраторы (`admin`, `integrator`) организации `wcb` — тот же механизм, что у журнала
(`/audit`): `require_roles("admin")` + `assert_wcb_org`. Другая организация и не-администраторы
получают 403. Пункт меню «Сервер» и переключатели уведомлений показываются только им.
Приём (POST) в сессии не нуждается — только подпись.

## Приём

Заголовки одинаковые для обоих эндпоинтов (как у Hub):

| заголовок | значение |
|---|---|
| `X-Notify-Producer` | `infra` |
| `X-Notify-Timestamp` | unix-время, окно ±300 с |
| `X-Notify-Signature` | hex `HMAC_SHA256(INFRA_EVENTS_SECRET, "{ts}.POST.{путь}." + тело)`, путь — например `/api/v1/infra/events` |

Любая ошибка подписи, пустой `INFRA_EVENTS_SECRET` (приём выключен) — `401`. Тело больше лимита — `413`
(событие 16 КБ, снимок 256 КБ). Неверная схема — `422`. Неизвестные поля игнорируются.

### `POST /api/v1/infra/events` — событие `wcb-alert`

```json
{"id":"20261111T100000-aaaa0001","ts":"2026-11-11T10:00:00Z","host":"wcb-1","level":"warn",
 "key":"disk.root","title":"Диск / заполнен на 86%","text":"подробности"}
```

`id` ≤100 знаков, `host` ≤100, `level` = `info|warn|crit|ok`, `key` ≤120 (`[A-Za-z0-9._@:-]`),
`title` ≤300, `text` ≤4000. Необязательные `prev_level`, `since`, `repeat` принимаются, не хранятся.
`id` — ключ идемпотентности: повтор отвечает `200 {"accepted":true,"duplicate":true}`, второй записи
и вторых уведомлений нет. Новое событие: `200 {"accepted":true,"duplicate":false}`.
Тексты хранятся и отдаются как простой текст (управляющие символы удаляются, разметка не интерпретируется).

### `POST /api/v1/infra/report` — снимок `report.json` (`wcb-watch`)

Формат `wcb-watch` как есть: `version`, `host`, `updated`, `summary`, `checks[]` (`key`, `check`, `mode`,
`name`, `status` = `ok|warn|crit|unknown`, `value`, `title`, `ts`), до 500 проверок. Хранится последний
снимок на host и история до 200 снимков на host (старые удаляются при приёме). Вместе со снимком
удаляются события старше 180 дней. Уведомлений снимок не создаёт.

## Чтение (администраторы wcb)

- `GET /api/v1/infra/status` — `{has_data, worst, stale, hosts[{host, worst, reported_at, stale, counts, checks}]}`.
  `worst` — худший статус из проверок; `stale` — снимок (по времени `updated`) старше 30 минут.
- `GET /api/v1/infra/events?level=warn,crit&key=disk.&host=&since=&until=&limit=50&offset=0` —
  `{total, items[]}`, новые первыми; `key` — префикс; `limit` ≤200.

## Уведомления

| событие | вид (`notification_prefs`) | по умолчанию | приоритет |
|---|---|---|---|
| `warn`, `crit`, `ok` (восстановление) | `infra_alerts` | включён | `crit` → `high`, остальные `normal` |
| `info` (суточная сводка) | `infra_digest` | выключен | `normal` |

Получатели — активные администраторы организации `wcb`, у которых включён вид (личные настройки
в профиле). `source='infra'`, ссылка `/infra`, ключ идемпотентности `infra:{id события}:{пользователь}`.
Без Notify уведомление остаётся в колокольчике Office; когда Notify настроен, `notifications.create`
пересылает его туда (вид `office.infra_alerts` / `office.infra_digest`).

## Включение на сервере

1. В `.env` Office: `INFRA_EVENTS_SECRET=<случайный секрет>` (генерировать на сервере, не печатать),
   перезапустить API. Миграция `0008_infra_monitoring` применяется обычным деплоем (`alembic upgrade head`).
2. В `/etc/wcb/alert.env` (root, 600) — тот же `INFRA_EVENTS_SECRET`.
3. Поставить доставщик по [deploy/infra/README.md](../deploy/infra/README.md): `/usr/local/sbin/wcb-alert-office`
   и ссылка `/etc/wcb/alert.d/50-office`; снимок отправлять после каждого запуска `wcb-watch fast`
   (`wcb-alert-office report`).
4. Проверка: `echo '{...событие...}' | wcb-alert-office` (код 0), страница `/infra` показывает данные.

Пока секрет пуст, приём выключен (401) — выкатка кода безопасна.

## Проверка в разработке

`tests/test_infra_monitoring.py` и `tests/test_infra_deliver.py` используют одноразовый Postgres
`127.0.0.1:5435/wcb_office_test` (поднимают через Docker, иначе пропускаются); второй файл запускает
сам скрипт доставщика против живого HTTP-сервера, то есть проверяет совместимость подписи.
