# Bitrix partner-leads claimer

Бот смотрит `https://worldcashbox.bitrix24.ru/marketplace/app/1/`, берёт заявки по городам из **Office**, создаёт/находит сделку в CRM и шлёт уведомление в Office.

## Настройки

Только в Office: https://office.worldcashbox.ru/partner-leads

- города, dry-run, интервал, ответственный Bitrix, emails уведомлений
- статус бота и история событий

Секреты (не в Office): `credentials.local.json` на VPS.

## Первый запуск на Hub (`/opt/wcb-office`)

```bash
cd /opt/wcb-office/bots/bitrix-partner-leads
cp credentials.example.json credentials.local.json
# заполнить office_email/password, bitrix_webhook_url

python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
playwright install chromium

# один раз с GUI/VNC или локально с пробросом — сохранить сессию Bitrix:
python login_save.py

# проверить разметку:
python probe.py

systemctl enable --now wcb-bitrix-partner-claimer
```

В Office: выключить dry-run и включить бота, когда готовы к бою.

## Важно

- Официального REST «взять заявку» нет — только UI (Playwright).
- Сессия Bitrix протухает → в Office придёт алерт, нужен повторный `login_save.py`.
