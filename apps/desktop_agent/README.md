# WCB Desktop Agent (Windows)

Локальный агент на ПК сотрудника для раздела Office **«Задачи на ПК»**.

## Для сотрудников

1. В Office: **Задачи на ПК** → **Скачать установщик** (`WCB-Desktop-Agent-Setup.exe`).
2. Установить, при первом запуске ввести код из **«Подключить этот ПК»**.
3. Оставить окно агента открытым (или включить автозапуск в мастере установки).
4. После обновления Office скачайте установщик ещё раз: агент на ПК работает до цели, пока задачу не отменят.

Установка по умолчанию: `%LOCALAPPDATA%\WCB\Desktop Agent\`.

## Сборка установщика (разработка / CI)

Только Windows:

```powershell
cd apps/desktop_agent
choco install innosetup -y   # один раз
powershell -ExecutionPolicy Bypass -File .\build.ps1
```

Результат: `dist/WCB-Desktop-Agent-Setup.exe`.

## Разработка без exe

```powershell
pip install -r requirements.txt
python agent.py
```