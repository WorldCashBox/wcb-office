# Доставщик тревог сервера в Office

`wcb-alert-office` — доставщик для `wcb-alert` и отправитель снимка `wcb-watch`.
Передаёт события и `report.json` в модуль «Состояние сервера» (`/infra`).
Только Python 3 и стандартная библиотека. Контракт: [docs/infra-monitoring.md](../../docs/infra-monitoring.md).

## Установка (делает координатор)

```bash
install -o root -g root -m 750 deploy/infra/wcb-alert-office /usr/local/sbin/wcb-alert-office
ln -s /usr/local/sbin/wcb-alert-office /etc/wcb/alert.d/50-office   # владелец root, без записи другим
install -o root -g root -m 600 /dev/null /etc/wcb/alert.env        # если файла ещё нет
```

В `/etc/wcb/alert.env` (root, 600) — строки `KEY=VALUE`:

```
INFRA_EVENTS_SECRET=<случайный секрет, тот же, что INFRA_EVENTS_SECRET в .env Office>
# INFRA_URL=http://127.0.0.1:8020/api/v1/infra   # по умолчанию
```

Доставщик запускается от root, потому что `wcb-alert` вызывает его из `/etc/wcb/alert.d/`
и скрипту нужен доступ к 600-файлам. Секрет нигде не печатается.

## Использование

- Событие: `wcb-alert` сам подаёт JSON на stdin (`wcb-alert-office < event.json`).
- Снимок: `wcb-alert-office report` (файл `/var/lib/wcb-watch/report.json`) или
  `wcb-alert-office report /путь/к/report.json`. Вызывать после каждого запуска `wcb-watch fast`
  (например, из его unit `ExecStartPost=`) — Office считает данные устаревшими через 30 минут.

Код возврата 0 — Office принял (повтор того же события тоже успех); 1 — сеть, таймаут (5 с), отказ
или нет секрета; 2 — неверный вызов или не JSON. Пока `INFRA_EVENTS_SECRET` в Office пуст, приём
выключен и Office отвечает 401.
