# Pulse: сигналы мониторинга сервиса

02.11.2026, локальное дополнение к Hub→Office→Notify, после завершения
thr_7tx8gxwwwq. Подписки подключений и их интерфейс сохранены.

`HubEvent` принимает `hub.service_degraded`/`hub.service_recovered`.
`deliver_to_subscribers` проверяет отдельную личную подписку `hub_service`,
выключенную по умолчанию, и прежний tenant/module access guard. Каналы
доставки выбираются в Notify; Hub не назначает email ответственного.
В NotificationSettings добавлена строка по существующей разметке/switch.

Проверено: 12 tests/test_hub_notifications.py (новые виды подписанного события,
подмена подписи, доступ, default-off и разделение подписок), web build/types,
copylint. Новый browser/SSO/live delivery тест не выполнялся. Выпуска нет.
Предупреждения build: прежний autoprefixer end в globals.css и webpack cache.

Связанные данные, units и границы: [H34 в Hub](../../content-hub/docs/service-monitoring-2026-11-02.md).
Перед включением нужен согласованный выпуск Office и Hub, общий приватный
маршрут/HMAC и проверка доставки у подписчика. Это не receipt production.
