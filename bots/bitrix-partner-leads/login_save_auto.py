# -*- coding: utf-8 -*-
"""Persistent Chrome profile + auto/flag save for Bitrix session."""

from __future__ import annotations

import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
APP = "https://worldcashbox.bitrix24.ru/marketplace/app/1/"
PROFILE = ROOT / "chrome_profile_local"
STATE = ROOT / "storage_state.local.json"
FLAG = ROOT / "SAVE.flag"


def logged_in(page) -> bool:
    url = (page.url or "").lower()
    if "worldcashbox.bitrix24.ru" not in url:
        return False
    if any(x in url for x in ("/login", "oauth", "auth/?","passport")):
        return False
    try:
        text = (page.locator("body").inner_text(timeout=2500) or "").lower()
    except Exception:
        return False
    bad = ("вход в битрикс24", "авторизуйтесь", "войти в систему", "remember me")
    if any(b in text for b in bad) and "marketplace" not in url:
        # login form
        if "пароль" in text and "войти" in text:
            return False
    return True


def main() -> None:
    if FLAG.exists():
        FLAG.unlink()
    PROFILE.mkdir(parents=True, exist_ok=True)
    print("Откроется Chrome (профиль сохраняется локально).")
    print("Войди в Bitrix и открой заявки. Можно просто написать в чат «готово».")
    print(f"Флаг сохранения: {FLAG}")

    with sync_playwright() as p:
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(PROFILE),
            headless=False,
            locale="ru-RU",
            viewport={"width": 1440, "height": 900},
            args=["--disable-blink-features=AutomationControlled"],
        )
        page = context.pages[0] if context.pages else context.new_page()
        page.goto(APP, wait_until="domcontentloaded", timeout=120_000)

        deadline = time.time() + 900
        stable = 0
        while time.time() < deadline:
            force = FLAG.exists()
            ok = False
            try:
                ok = logged_in(page)
            except Exception:
                ok = False
            if force or ok:
                stable += 1
            else:
                stable = 0
            # force save immediately on flag; auto after ~4s stable
            if force or stable >= 2:
                context.storage_state(path=str(STATE))
                if FLAG.exists():
                    FLAG.unlink()
                print(f"OK: saved {STATE} bytes={STATE.stat().st_size}")
                context.close()
                return
            time.sleep(2)

        context.close()
        raise SystemExit("timeout")


if __name__ == "__main__":
    main()
