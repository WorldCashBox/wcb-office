# Dogfood-тенант платформы

WCB Office — **тенант №0** модульной CRM-платформы из:

- [CRM/docs/modular-crm-platform-prd.md](../../CRM/docs/modular-crm-platform-prd.md)
- [CRM/docs/modular-crm-platform-tech.md](../../CRM/docs/modular-crm-platform-tech.md)

Сейчас dogfood без CRM-ядра (contacts/deals): auth + shell + modules registry + knowledge.

Дальше без ломки каркаса:

1. Добавить модуль `deals` / ядро CRM в тот же issuer и `modules.yaml`.
2. Content Hub остаётся sellable SKU.
3. Knowledge остаётся `internal_only`.

Не склеивать кодовые базы Hub/Tasks в монолит — только общий auth и меню.

**Задачи (board):** UI — in-shell модуль Office `https://office.worldcashbox.ru/tasks` (виды: План / Доска / Итог).
Данные и HTTP API остаются в сервисе Tasks (`tasks.worldcashbox.ru/api/*`, CLI).
HTML на tasks-хосте редиректит на Office `/tasks`. Старый `/board` редиректит на `/tasks`.
