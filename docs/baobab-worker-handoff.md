# Baobab worker handoff

## Контекст

На production Office API `baobab_sync` запускается внутри того же Uvicorn-процесса,
что и HTTP API и остальные фоновые циклы. Процесс неоднократно доходил примерно до
800 MB anonymous RSS и попадал под глобальный OOM killer.

## Задача для отдельного разработчика

Вынести Baobab sync в отдельный worker-процесс, не меняя контракт и поведение
интеграции:

1. `baobab_sync.run_forever()` не должен запускаться из `app.main.lifespan` API.
2. Создать отдельную точку запуска worker-а с собственным lifecycle, логами и
   ограничением памяти.
3. Сохранить текущие cursor/idempotency правила, обработку вложений, outbound relay
   и `ingest_user_message`-семантику.
4. Не допустить параллельных sync для одной организации.
5. Добавить backoff на `ReadTimeout`/ошибки внешнего сервиса и bounded batch.
6. После вынесения проверить, что HTTP API не содержит Baobab worker task, а worker
   можно отдельно перезапустить и ограничить через systemd/PM2.

## Приёмка

- отдельный процесс виден в process tree;
- Office API RSS не растёт от Baobab sync;
- повторный запуск worker-а не создаёт дубликатов;
- ошибки worker-а не перезапускают HTTP API;
- тесты на cursor, idempotency, timeout/backoff и graceful shutdown.

Этот документ намеренно не предлагает изменений в Baobab-коде в текущей задаче.
