# -*- coding: utf-8 -*-
"""
Interactive: open Bitrix marketplace app, save storage_state for headless bot.

  python login_save.py
"""

from __future__ import annotations

from pathlib import Path

from playwright.sync_api import sync_playwright

from common import load_creds

ROOT = Path(__file__).resolve().parent


def main() -> None:
    creds = load_creds()
    state_path = ROOT / (creds.get("storage_state_path") or "storage_state.local.json")
    app_url = "https://worldcashbox.bitrix24.ru/marketplace/app/1/"
    print(f"Open Bitrix, log in if needed, open partner leads, then press Enter here.")
    print(f"Will save session to {state_path}")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False)
        context = browser.new_context(
            storage_state=str(state_path) if state_path.exists() else None,
            locale="ru-RU",
            viewport={"width": 1440, "height": 900},
        )
        page = context.new_page()
        page.goto(app_url, wait_until="domcontentloaded", timeout=120_000)
        input("After you see the partner leads UI, press Enter to save session… ")
        context.storage_state(path=str(state_path))
        print(f"Saved {state_path}")
        browser.close()


if __name__ == "__main__":
    main()
