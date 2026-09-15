# PRD Task Plan: WCB Sites CMS

## Цель

Подготовить продуктовые требования и технический дизайн отдельного sellable-модуля **WCB Sites**: мультисайтовой CMS для управления операционным контентом сайта без деплоя кода.

## Scope

- Slug: `sites-cms`
- Первая production-вертикаль: `worldcashbox.ru`
- Каноническая архитектура: [ADR-0001](adr/0001-sites-cms-product-boundaries.md)
- Владение данными: [source-of-truth matrix](sites-cms-source-of-truth.md)

## Фазы

- [x] Phase 1: Инициализировать четыре PRD-файла
- [x] Phase 2: Собрать требования из обсуждения, ADR и текущих модулей
- [x] Phase 2.5: Просканировать edge-case паттерны в Office, Hub и site admin
- [x] Phase 3: Проанализировать текущие content flows и ограничения миграции
- [x] Phase 4: Сравнить архитектурные варианты A/B/C и выбрать целевой
- [x] Phase 5: Написать продуктовый PRD
- [x] Phase 6: Написать технический дизайн
- [x] Phase 7: Проверить границы, критерии приёмки и соответствие ADR

## Статус

**DRAFT v0.1 — готов к продуктовому согласованию.** Реализация не начата.

## Журнал

- 2026-09-14 — обсуждена идея отдельной CMS как модуля Office; выявлены пересечения с Content Hub, Site Chat и `/admin` основного сайта.
- 2026-09-15 — принят ADR-0001: независимые SKU, единый platform identity, один write-owner, versioned release contract.
- 2026-09-15 — Phase 2.5: подтверждены soft delete, version history, loading/empty/error states, Pydantic validation, retry и idempotency patterns.
- 2026-09-15 — выбран Option A: отдельный modular monolith WCB Sites с PostgreSQL, worker и push-release adapter.
- 2026-09-15 — сформированы PRD v0.1 и Tech v0.1.

## Артефакты

| Файл | Назначение | Статус |
|---|---|---|
| `sites-cms-prd-task-plan.md` | фазы и решения | Current |
| `sites-cms-prd-notes.md` | evidence, edge cases, A/B/C | Draft v0.1 |
| `sites-cms-prd.md` | что и зачем | Draft v0.1 |
| `sites-cms-tech.md` | как реализовать | Draft v0.1 |

## Принятые рабочие решения v0.1

- Продукт и module id: `WCB Sites` / `sites`; старый `site` — только миграционный alias.
- Первый tenant и первый сайт: WCB / `worldcashbox`.
- Второй человек не обязателен для публикации: пользователь с `publish` может одобрить собственную ревизию, действие всегда аудируется.
- Удаление контента — архивирование; опубликованные release и audit не удаляются обычным пользователем.
- Первая доставка — push immutable release; direct JSON write остаётся только внутренней реализацией site adapter.
- CMS не редактирует статьи Hub и данные Chat.

## Решения до старта каталожной миграции

- [ ] Утвердить owner категории товара после импорта СБИС: CMS или детерминированное правило.
- [ ] Утвердить поля первого `page_content` для `worldcashbox.ru`.
- [ ] Выбрать production object storage, совместимый с S3 API.

Эти пункты не блокируют scaffold и фундамент entries/releases, но блокируют соответствующие production-фичи.
