# PRD Task Plan: переход Office к multi-tenant SaaS

## Цель

Подготовить продуктовое ТЗ и технический дизайн безопасного перехода текущего WCB Office от dogfood-тенанта к freemium multi-tenant SaaS с организациями, членством, разграничением доступа и entitlements.

## Владелец

WorldCashBox / Дмитрий и Карина

## Фазы

- [x] Phase 1: Инициализация четырёх файлов ✓
- [x] Phase 2: Сбор требований ✓
- [x] Phase 2.5: Анализ edge cases по кодовой базе ✓
- [x] Phase 3: Исследование и анализ ✓
- [x] Phase 4: Архитектурные варианты A/B/C и выбор ✓
- [x] Phase 5: Продуктовое ТЗ ✓
- [x] Phase 6: Технический дизайн ✓
- [x] Phase 7: Проверка и финализация ✓

## Статус

**COMPLETE** — PRD и technical design подтверждены.

## Принятые исходные решения

- Целевая поставка: shared multi-tenant SaaS на `office.worldcashbox.ru`.
- Данные облачных организаций хранятся в общей БД и изолируются по `org_id`.
- Коробка / managed instance позже использует тот же код и отдельный private deploy.
- Office остаётся control plane; доменная логика остаётся в отдельных sellable-модулях.
- Поддомены организаций и custom domains не входят в первый запуск.
- Первый технический этап — не форма регистрации, а модель организаций, membership, миграция `wcb` и fail-closed tenant isolation.

## Progress Log

- 2026-09-23 15:55 UTC+5 — Phase 1 завершена: создан комплект PRD-файлов со scope `office-saas-transition`.
- 2026-09-23 15:55 UTC+5 — Зафиксирован исходный контекст ADR-0002 и проведён первичный scan auth/users/tenant patterns; вопросы Phase 2 подготовлены.
- 2026-09-23 16:05 UTC+5 — Согласованы composable entitlements без жёстких тарифов, multi-org в v1, обязательное название организации и отсутствие отдельной solo/B2C-модели.
- 2026-09-23 16:12 UTC+5 — Согласованы обязательная email verification, роль owner с передачей владения и управление участниками только для owner/admin; начат выбор auth methods.
- 2026-09-23 16:25 UTC+5 — Согласованы password baseline v1, Yandex ID во втором этапе и необязательная MFA с архитектурной готовностью.
- 2026-09-23 16:26 UTC+5 — Phase 2 завершена: согласованы lifecycle org/invites и изменяемый default signup offering.
- 2026-09-23 16:32 UTC+5 — Phase 2.5 завершена: инвентаризированы tenant gaps; критичны глобальные Knowledge/Files/Users/Audit и fail-open WCB defaults.
- 2026-09-23 16:32 UTC+5 — Phase 3 завершена: требования сверены с OWASP multi-tenant/auth/session guidance; подтверждена модель global user → membership → active org.
- 2026-09-23 16:35 UTC+5 — Скорректирован приоритет: Tasks → роли/организации → Knowledge/Files; Deals и Sites не используются как стартовая опора. Зафиксировано, что Content Hub уже самостоятельный модуль, а Knowledge/Files пока физически живут в Office.
- 2026-09-23 16:40 UTC+5 — Разобран полный транскрипт созвона с Кариной: отделены решения от гипотез; добавлены три rollout-варианта. Предварительно рекомендована закрытая multi-tenant beta на двух design partners перед публичным freemium.
- 2026-09-23 16:49 UTC+5 — Phase 4 завершена: выбраны shared DB architecture B и публичный signup с configurable default offering; тарифы и payment automation не блокируют регистрацию.
- 2026-09-23 16:58 UTC+5 — Phase 5 завершена: подготовлен полный PRD с требованиями, flows, launch gates и rollout.
- 2026-09-23 16:58 UTC+5 — Phase 6 завершена: подготовлен technical design со схемой данных, auth/session contract, API, isolation, migration и rollback.
- 2026-09-23 16:59 UTC+5 — Phase 7 завершена: Дмитрий подтвердил PRD и technical design; документы переведены в FINAL.
