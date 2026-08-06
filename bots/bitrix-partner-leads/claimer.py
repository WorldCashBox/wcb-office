# -*- coding: utf-8 -*-
"""
Bitrix partner-leads auto-claimer.

Только общая лента со свободным слотом («Ещё можно взять» + кнопка «ВЗЯТЬ ЗАЯВКУ»).
Не трогает «В работе». Учитывает дневной лимит из Office.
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

# Real take button in free feed
CLAIM_BTN_RE = re.compile(r"взять\s+заявку", re.I)
# Free slot markers
FREE_RE = re.compile(r"ещ[её]\s+можно\s+взять", re.I)
# Occupied / cannot take
BLOCKED_RE = re.compile(
    r"нет\s+свободных\s+мест|нельзя\s+взять|открыть\s+сделку|квалификация",
    re.I,
)


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def lead_id_from_text(text: str, city: str) -> str:
    raw = f"{city}|{re.sub(r'\s+', ' ', text)[:400]}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def collect_frames(page: Page) -> list[Frame]:
    frames = list(page.frames)
    frames.sort(
        key=lambda f: (
            0 if "marketplace" in (f.url or "") or "app" in (f.url or "") else 1,
            f.url,
        )
    )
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
    if "авторизуйтесь" in low or "вход в битрикс24" in low:
        return True
    if "войти" in low and "marketplace" not in url and "пароль" in low:
        return True
    return False


def is_free_claimable(text: str) -> bool:
    """Row from common feed that still has a free take slot."""
    if not text:
        return False
    if BLOCKED_RE.search(text) and not FREE_RE.search(text):
        return False
    if not FREE_RE.search(text):
        return False
    if not CLAIM_BTN_RE.search(text):
        return False
    # «В работе» rows usually have Open deal / Qualification without free take
    if re.search(r"открыть\s+сделку", text, re.I):
        return False
    return True


def extract_cards(frame: Frame) -> list[dict[str, Any]]:
    cards: list[dict[str, Any]] = []
    selectors = ["tr", "[role='row']", "[class*='item']", "[class*='lead']", "[class*='Lead']"]
    seen: set[str] = set()
    for sel in selectors:
        try:
            locs = frame.locator(sel).all()
        except Exception:
            continue
        for loc in locs[:100]:
            try:
                text = (loc.inner_text(timeout=400) or "").strip()
            except Exception:
                continue
            if len(text) < 30 or len(text) > 3000:
                continue
            if not is_free_claimable(text):
                continue
            key = re.sub(r"\s+", " ", text)[:280]
            if key in seen:
                continue
            seen.add(key)
            cards.append({"text": text, "locator": loc, "frame": frame})
    cards.sort(key=lambda c: len(c["text"]))
    return cards


def find_claim_button(card_loc):
    """Strict: button/link whose text is «Взять заявку» inside this card only."""
    try:
        btn = card_loc.locator("button, a, [role=button]").filter(has_text=CLAIM_BTN_RE).first
        if btn.count() and btn.is_visible():
            return btn
    except Exception:
        pass
    try:
        btn = card_loc.get_by_role("button", name=CLAIM_BTN_RE).first
        if btn.count() and btn.is_visible():
            return btn
    except Exception:
        pass
    return None


def parse_title_company(text: str) -> tuple[str, str]:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    skip = re.compile(r"взять|ещ[её]\s+можно|подробнее|битрикс24|квалификация", re.I)
    useful = [ln for ln in lines if not skip.search(ln) and len(ln) > 3]
    title = (useful[0] if useful else (lines[0] if lines else text))[:200]
    company = (useful[1] if len(useful) > 1 else "")[:200]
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

    def daily_limit(self, settings: dict[str, Any]) -> int:
        try:
            return max(0, min(20, int(settings.get("daily_limit", 1))))
        except (TypeError, ValueError):
            return 1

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

    def ensure_deal(
        self,
        settings: dict[str, Any],
        *,
        city: str,
        title: str,
        company: str,
        raw: str,
    ) -> dict[str, Any] | None:
        if not self.bitrix or not settings.get("create_deal_if_missing", True):
            return None
        needle = company or title
        found = self.bitrix.find_recent_deal(needle) if needle else None
        if found:
            try:
                self.bitrix.set_assignee(found["id"], int(settings["bitrix_assignee_id"]))
            except Exception as e:
                LOG.warning("set assignee failed: %s", e)
            return found
        deal_title = f"Партнёрская заявка · {city} · {company or title}"
        comments = (
            f"Автозабор партнёрской заявки\n"
            f"Город: {city}\n"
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
        dry_run: bool,
    ) -> bool:
        """Returns True if an action was recorded (claim or dry_run)."""
        title, company = parse_title_company(text)
        ext_id = lead_id_from_text(text, city)
        if ext_id in self.processed:
            return False

        control = find_claim_button(card_loc)
        if not control:
            LOG.info("Skip city=%s — no in-card «Взять заявку» button", city)
            return False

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
                    "notify": False,
                }
            )
            self.processed.add(ext_id)
            save_processed(self.processed)
            return True

        control.click(timeout=5000)
        LOG.info("Clicked «Взять заявку» city=%s title=%s", city, title)
        time.sleep(2.0)

        deal = None
        try:
            deal = self.ensure_deal(settings, city=city, title=title, company=company, raw=text)
        except Exception as e:
            LOG.exception("deal create/find failed: %s", e)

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
        self.report_status(
            settings,
            session_ok=True,
            last_claim_at=utc_now(),
            message=f"claimed {city}",
        )
        return True

    def poll_once(self, page: Page, settings: dict[str, Any]) -> None:
        app_url = settings["app_url"]
        if app_url.rstrip("/") not in (page.url or ""):
            page.goto(app_url, wait_until="domcontentloaded", timeout=120_000)
            page.wait_for_timeout(2000)
        else:
            try:
                page.reload(wait_until="domcontentloaded", timeout=60_000)
            except Exception:
                page.goto(app_url, wait_until="domcontentloaded", timeout=120_000)
            page.wait_for_timeout(1500)

        if session_looks_lost(page):
            LOG.error("Bitrix session lost")
            if not self._session_alerted:
                self.office.post_event(
                    {
                        "external_id": f"session-{utc_now()[:13]}",
                        "status": "session_lost",
                        "title": "Нужен повторный login_save",
                        "detail": {"url": page.url},
                        "notify": True,
                    }
                )
                self._session_alerted = True
            self.report_status(
                settings,
                ok=False,
                session_ok=False,
                message="session lost — run login_save",
                last_error="session_lost",
            )
            return

        self._session_alerted = False
        limit = self.daily_limit(settings)
        if self.claims_today >= limit:
            self.report_status(
                settings,
                session_ok=True,
                message=f"daily limit reached {self.claims_today}/{limit}",
            )
            return

        cities = settings.get("cities") or []
        dry_run = bool(settings.get("dry_run"))
        matched = 0
        acted = 0

        for frame in collect_frames(page):
            if acted >= 1 or self.claims_today >= limit:
                break
            for card in extract_cards(frame):
                if acted >= 1 or self.claims_today >= limit:
                    break
                city = city_match(card["text"], cities)
                if not city:
                    continue
                matched += 1
                if self.handle_match(
                    settings,
                    city=city,
                    text=card["text"],
                    card_loc=card["locator"],
                    dry_run=dry_run,
                ):
                    acted += 1

        self.report_status(
            settings,
            session_ok=True,
            message=f"poll ok matched={matched} acted={acted} today={self.claims_today}/{limit}",
            last_error=None,
        )

    def run(self) -> None:
        if not self.state_path.exists():
            raise SystemExit(f"Missing {self.state_path} — run login_save first")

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
                                "detail": {
                                    "error": str(e),
                                    "trace": traceback.format_exc()[-1500:],
                                },
                                "notify": True,
                            }
                        )
                    except Exception:
                        pass
                    time.sleep(backoff)
                    backoff = min(60, backoff * 2)
                    continue

                # If daily limit hit, poll slower
                limit = self.daily_limit(settings)
                interval = int(settings.get("poll_interval_sec") or 5)
                if self.claims_today >= limit:
                    interval = max(interval, 60)
                time.sleep(max(2, interval))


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
