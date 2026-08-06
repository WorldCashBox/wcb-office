# -*- coding: utf-8 -*-
"""
Bitrix partner-leads auto-claimer.

Settings live in Office (https://office.worldcashbox.ru/partner-leads).
This process only holds secrets: Office login, Bitrix webhook, browser storage_state.
"""

from __future__ import annotations

import hashlib
import logging
import re
import sys
import time
import traceback
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from playwright.sync_api import Frame, Page, sync_playwright

from bitrix_rest import BitrixRest
from common import city_match, load_creds, load_processed, save_processed
from office_client import OfficeClient

ROOT = Path(__file__).resolve().parent
LOG = logging.getLogger("partner-claimer")

CLAIM_RE = re.compile(r"взять|забрать|принять\s+заявк", re.I)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def lead_id_from_text(text: str, city: str) -> str:
    raw = f"{city}|{text[:400]}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def collect_frames(page: Page) -> list[Frame]:
    # Prefer app iframes; always include main
    frames = list(page.frames)
    frames.sort(key=lambda f: (0 if "marketplace" in (f.url or "") or "app" in (f.url or "") else 1, f.url))
    return frames


def session_looks_lost(page: Page) -> bool:
    url = (page.url or "").lower()
    if "login" in url or "auth" in url or "oauth" in url:
        return True
    try:
        body = page.locator("body").inner_text(timeout=3000)
    except Exception:
        return True
    low = body.lower()
    if "войти" in low and "marketplace" not in url:
        return True
    if "авторизуйтесь" in low or "вход в битрикс24" in low:
        return True
    return False


def extract_cards(frame: Frame) -> list[dict[str, Any]]:
    """Extract only rows that clearly expose a claim action + look like a lead."""
    cards: list[dict[str, Any]] = []
    selectors = [
        "tr",
        "[role='row']",
        "[class*='lead']",
        "[class*='Lead']",
        "[class*='request']",
        "[class*='Request']",
        "[class*='item']",
    ]
    seen_text: set[str] = set()
    for sel in selectors:
        try:
            locs = frame.locator(sel).all()
        except Exception:
            continue
        for loc in locs[:80]:
            try:
                text = (loc.inner_text(timeout=400) or "").strip()
            except Exception:
                continue
            if len(text) < 20 or len(text) > 2000:
                continue
            if not CLAIM_RE.search(text):
                continue
            # skip chrome / section headers
            low = text.lower()
            if low.count("\n") < 1 and len(text) < 40:
                continue
            key = re.sub(r"\s+", " ", text)[:240]
            if key in seen_text:
                continue
            seen_text.add(key)
            cards.append({"text": text, "has_claim_text": True, "locator": loc, "frame": frame})
    # Prefer smaller cards (more specific) — sort by text length ascending
    cards.sort(key=lambda c: len(c["text"]))
    return cards


def find_claim_control(card_loc, frame: Frame):
    # ONLY inside the card — never fall back to "any button on page"
    _ = frame
    try:
        btn = card_loc.locator("button, a, [role=button], input[type=button], span").filter(has_text=CLAIM_RE).first
        if btn.count() and btn.is_visible():
            return btn
    except Exception:
        pass
    try:
        inner = card_loc.get_by_text(CLAIM_RE).first
        if inner.count() and inner.is_visible():
            return inner
    except Exception:
        pass
    return None


def parse_title_company(text: str) -> tuple[str, str]:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    title = lines[0][:200] if lines else text[:120]
    company = ""
    for ln in lines[1:6]:
        if CLAIM_RE.search(ln):
            continue
        if len(ln) > 2:
            company = ln[:200]
            break
    return title, company


class Claimer:
    def __init__(self) -> None:
        self.creds = load_creds()
        self.office = OfficeClient(
            self.creds["office_url"],
            self.creds["office_email"],
            self.creds["office_password"],
        )
        webhook = self.creds.get("bitrix_webhook_url") or ""
        self.bitrix = BitrixRest(webhook) if webhook else None
        self.state_path = ROOT / (self.creds.get("storage_state_path") or "storage_state.local.json")
        self.processed = load_processed()
        self._session_alerted = False
        self.claims_today = 0
        self._day = datetime.now(timezone.utc).date()

    def close(self) -> None:
        self.office.close()

    def refresh_day_counter(self) -> None:
        today = datetime.now(timezone.utc).date()
        if today != self._day:
            self._day = today
            self.claims_today = 0

    def report_status(self, settings: dict[str, Any], **extra: Any) -> None:
        payload = {
            "ok": True,
            "enabled": bool(settings.get("enabled")),
            "dry_run": bool(settings.get("dry_run")),
            "last_poll_at": utc_now(),
            "claims_today": self.claims_today,
            "message": extra.pop("message", "ok"),
            **extra,
        }
        try:
            self.office.put_status(payload)
        except Exception as e:
            LOG.warning("status update failed: %s", e)

    def ensure_deal(self, settings: dict[str, Any], *, city: str, title: str, company: str, raw: str) -> dict[str, Any] | None:
        if not self.bitrix:
            return None
        needle = company or title
        found = self.bitrix.find_recent_deal(needle) if needle else None
        if found:
            try:
                self.bitrix.set_assignee(found["id"], int(settings["bitrix_assignee_id"]))
            except Exception as e:
                LOG.warning("set assignee failed: %s", e)
            return found
        if not settings.get("create_deal_if_missing", True):
            return None
        deal_title = f"Партнёрская заявка · {city} · {company or title}"
        comments = (
            f"Автозабор партнёрской заявки\n"
            f"Город: {city}\n"
            f"Компания/имя: {company or '—'}\n"
            f"Источник: {settings.get('app_url')}\n\n"
            f"{raw[:1500]}"
        )
        return self.bitrix.create_deal(
            title=deal_title[:255],
            comments=comments,
            assignee_id=int(settings["bitrix_assignee_id"]),
            category_id=int(settings.get("deal_category_id") or 0),
            city=city,
        )

    def handle_match(
        self,
        settings: dict[str, Any],
        *,
        city: str,
        text: str,
        card_loc,
        frame: Frame,
        dry_run: bool,
    ) -> None:
        title, company = parse_title_company(text)
        ext_id = lead_id_from_text(text, city)
        if ext_id in self.processed:
            return

        if dry_run:
            LOG.info("DRY-RUN would claim city=%s title=%s", city, title)
            self.office.post_event(
                {
                    "external_id": ext_id,
                    "city": city,
                    "title": title,
                    "company": company,
                    "status": "dry_run",
                    "dry_run": True,
                    "detail": {"snippet": text[:500]},
                    "notify": True,
                }
            )
            self.processed.add(ext_id)
            save_processed(self.processed)
            return

        control = find_claim_control(card_loc, frame)
        if not control:
            LOG.warning("No claim button for city=%s", city)
            self.office.post_event(
                {
                    "external_id": ext_id,
                    "city": city,
                    "title": title,
                    "company": company,
                    "status": "error",
                    "detail": {"error": "claim button not found", "snippet": text[:500]},
                    "notify": True,
                }
            )
            self.processed.add(ext_id)
            save_processed(self.processed)
            return

        control.click(timeout=5000)
        LOG.info("Clicked claim city=%s title=%s", city, title)
        time.sleep(1.5)

        deal = None
        try:
            deal = self.ensure_deal(settings, city=city, title=title, company=company, raw=text)
        except Exception as e:
            LOG.exception("deal create/find failed")
            self.office.post_event(
                {
                    "external_id": ext_id,
                    "city": city,
                    "title": title,
                    "company": company,
                    "status": "claimed",
                    "detail": {"deal_error": str(e), "snippet": text[:500]},
                    "notify": True,
                }
            )
            self.processed.add(ext_id)
            save_processed(self.processed)
            self.claims_today += 1
            return

        self.office.post_event(
            {
                "external_id": ext_id,
                "city": city,
                "title": title,
                "company": company,
                "status": "claimed",
                "deal_id": deal["id"] if deal else None,
                "deal_url": deal["url"] if deal else None,
                "detail": {"snippet": text[:500]},
                "notify": True,
            }
        )
        self.processed.add(ext_id)
        save_processed(self.processed)
        self.claims_today += 1
        self.report_status(settings, session_ok=True, last_claim_at=utc_now(), message=f"claimed {city}")

    def poll_once(self, page: Page, settings: dict[str, Any]) -> None:
        app_url = settings["app_url"]
        if app_url.rstrip("/") not in (page.url or ""):
            page.goto(app_url, wait_until="domcontentloaded", timeout=120_000)
            page.wait_for_timeout(1500)
        else:
            try:
                page.reload(wait_until="domcontentloaded", timeout=60_000)
            except Exception:
                page.goto(app_url, wait_until="domcontentloaded", timeout=120_000)
            page.wait_for_timeout(1200)

        if session_looks_lost(page):
            LOG.error("Bitrix session lost")
            if not self._session_alerted:
                self.office.post_event(
                    {
                        "external_id": f"session-{utc_now()[:13]}",
                        "status": "session_lost",
                        "title": "Нужен повторный login_save.py",
                        "detail": {"url": page.url},
                        "notify": True,
                    }
                )
                self._session_alerted = True
            self.report_status(
                settings,
                ok=False,
                session_ok=False,
                message="session lost — run login_save.py",
                last_error="session_lost",
            )
            return

        self._session_alerted = False
        cities = settings.get("cities") or []
        dry_run = bool(settings.get("dry_run"))
        matched = 0

        claimed_this_poll = 0
        for frame in collect_frames(page):
            cards = extract_cards(frame)
            for card in cards:
                if claimed_this_poll >= 2:
                    break
                if not card.get("has_claim_text"):
                    continue
                city = city_match(card["text"], cities)
                if not city:
                    continue
                matched += 1
                before = len(self.processed)
                self.handle_match(
                    settings,
                    city=city,
                    text=card["text"],
                    card_loc=card["locator"],
                    frame=frame,
                    dry_run=dry_run,
                )
                # count only newly processed
                if len(self.processed) > before:
                    claimed_this_poll += 1
            if claimed_this_poll >= 2:
                break

        self.report_status(
            settings,
            session_ok=True,
            message=f"poll ok, matched={matched}, acted={claimed_this_poll}",
            last_error=None,
        )

    def run(self) -> None:
        if not self.state_path.exists():
            raise SystemExit(f"Missing {self.state_path} — run login_save.py on the server first")

        headed = bool(self.creds.get("headed"))
        LOG.info("Starting claimer headed=%s", headed)

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=not headed)
            context = browser.new_context(
                storage_state=str(self.state_path),
                locale="ru-RU",
                viewport={"width": 1440, "height": 900},
            )
            page = context.new_page()
            backoff = 5
            while True:
                self.refresh_day_counter()
                try:
                    settings = self.office.get_settings()
                except Exception as e:
                    LOG.error("settings fetch failed: %s", e)
                    time.sleep(15)
                    continue

                if not settings.get("enabled"):
                    self.report_status(settings, session_ok=True, message="disabled in Office")
                    time.sleep(max(10, int(settings.get("poll_interval_sec") or 5)))
                    continue

                try:
                    self.poll_once(page, settings)
                    backoff = 5
                    # persist cookies occasionally
                    try:
                        context.storage_state(path=str(self.state_path))
                    except Exception:
                        pass
                except Exception as e:
                    LOG.exception("poll failed")
                    try:
                        self.report_status(
                            settings,
                            ok=False,
                            session_ok=False,
                            message="poll error",
                            last_error=str(e)[:500],
                        )
                        self.office.post_event(
                            {
                                "external_id": f"err-{utc_now()}",
                                "status": "error",
                                "title": "Ошибка цикла бота",
                                "detail": {"error": str(e), "trace": traceback.format_exc()[-1500:]},
                                "notify": True,
                            }
                        )
                    except Exception:
                        pass
                    time.sleep(backoff)
                    backoff = min(60, backoff * 2)
                    continue

                time.sleep(max(2, int(settings.get("poll_interval_sec") or 5)))


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        stream=sys.stdout,
    )
    claimer = Claimer()
    try:
        claimer.run()
    finally:
        claimer.close()


if __name__ == "__main__":
    main()
