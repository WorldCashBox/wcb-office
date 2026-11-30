"""Расписание и проверка ФНС для инженерного отдела.

Не читает и не пишет карточки отдела разработки.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx

KINDS = ("diagnostics", "repair", "registration", "reregistration")
FNS_URL = "https://www.nalog.gov.ru/"
FNS_SLOW_SEC = 6.0


def duration_minutes(kind: str, client_in_office: bool) -> int:
    if kind == "diagnostics" and client_in_office:
        return 15
    return 60


def _ceil_half_hour(moment: datetime) -> datetime:
    moment = moment.astimezone(UTC).replace(second=0, microsecond=0)
    add = (30 - moment.minute % 30) % 30
    return moment + timedelta(minutes=add)


def place_start(busy_starts: list[datetime], requested: datetime | None) -> datetime:
    """Если старт совпал с уже стоящей задачей, сдвинуть на 30 минут."""
    start = _ceil_half_hour(requested or datetime.now(UTC))
    taken = {_ceil_half_hour(item) for item in busy_starts}
    while start in taken:
        start += timedelta(minutes=30)
    return start


async def probe_fns() -> tuple[bool, str]:
    started = datetime.now(UTC)
    try:
        async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
            response = await client.get(FNS_URL)
        elapsed = (datetime.now(UTC) - started).total_seconds()
    except httpx.HTTPError:
        return False, "Сайт ФНС не открылся"
    if response.status_code >= 500 or elapsed >= FNS_SLOW_SEC:
        return False, "Сайт ФНС долго грузится или обрывается"
    if response.status_code >= 400:
        return False, "Сайт ФНС ответил ошибкой"
    return True, "Сайт ФНС открывается"
