# -*- coding: utf-8 -*-
"""
Probe marketplace/app/1 structure — dumps frames + text + candidate buttons.

  python probe.py
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

from common import load_creds

ROOT = Path(__file__).resolve().parent
ART = ROOT / "artifacts"


def main() -> None:
    creds = load_creds()
    state_path = ROOT / (creds.get("storage_state_path") or "storage_state.local.json")
    if not state_path.exists():
        raise SystemExit(f"No {state_path} — run login_save.py first")
    ART.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    app_url = "https://worldcashbox.bitrix24.ru/marketplace/app/1/"

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(storage_state=str(state_path), locale="ru-RU")
        page = context.new_page()
        page.goto(app_url, wait_until="networkidle", timeout=120_000)
        page.wait_for_timeout(3000)

        frames = []
        for fr in page.frames:
            try:
                text = fr.locator("body").inner_text(timeout=3000)[:4000]
            except Exception as e:
                text = f"<err {e}>"
            frames.append({"url": fr.url, "name": fr.name, "text_sample": text})

        buttons = []
        for fr in page.frames:
            try:
                locs = fr.get_by_role("button").all()
                for loc in locs[:40]:
                    try:
                        t = (loc.inner_text(timeout=500) or "").strip()
                        if t:
                            buttons.append({"frame": fr.url, "text": t[:120]})
                    except Exception:
                        pass
                # also links that look like take
                for loc in fr.locator("a, button, [role=button]").all()[:80]:
                    try:
                        t = (loc.inner_text(timeout=300) or "").strip()
                        if re.search(r"взять|забрать|принять", t, re.I):
                            buttons.append({"frame": fr.url, "text": t[:120], "kind": "claimish"})
                    except Exception:
                        pass
            except Exception as e:
                buttons.append({"frame": fr.url, "error": str(e)})

        shot = ART / f"probe-{stamp}.png"
        page.screenshot(path=str(shot), full_page=True)
        out = {
            "url": page.url,
            "title": page.title(),
            "frames": frames,
            "buttons": buttons,
            "screenshot": str(shot),
        }
        out_path = ART / f"probe-{stamp}.json"
        out_path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
        print(json.dumps({"ok": True, "out": str(out_path), "shot": str(shot)}, ensure_ascii=False))
        browser.close()


if __name__ == "__main__":
    main()
