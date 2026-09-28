# Dogfood-тенант платформы

WCB Office — **тенант №0** модульной CRM-платформы из:

- [CRM/docs/modular-crm-platform-prd.md](../../CRM/docs/modular-crm-platform-prd.md)
- [CRM/docs/modular-crm-platform-tech.md](../../CRM/docs/modular-crm-platform-tech.md)

Продуктовая модель поставки (SaaS / коробка / доработки): [ADR-0002](adr/0002-office-saas-product-model.md). Dogfood ≠ готовый self-service; публичная регистрация и биллинг — следующий слой control plane.

Сейчас dogfood: auth + shell + modules registry + knowledge; модуль `deals` уже в контуре dogfood/demo.

Дальше без ломки каркаса:

1. Внешние tenant'ы и entitlements по [ADR-0002](adr/0002-office-saas-product-model.md) (регистрация, подписки).
2. Content Hub остаётся sellable SKU.
3. Knowledge остаётся `internal_only`.

Не склеивать кодовые базы Hub/Tasks в монолит — только общий auth и меню.

**Задачи (board):** UI — in-shell модуль Office `https://office.worldcashbox.ru/tasks` (виды: План / Доска / Итог).
Данные и HTTP API остаются в сервисе Tasks (`tasks.worldcashbox.ru/api/*`, CLI).
HTML на tasks-хосте редиректит на Office `/tasks`. Старый `/board` редиректит на `/tasks`.
