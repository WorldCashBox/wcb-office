"""Postgres fixed-window rate limiter (safe across workers/instances)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession


async def allow(
    db: AsyncSession,
    key: str,
    *,
    limit: int = 10,
    window_sec: float = 60.0,
) -> bool:
    """Increment the current window bucket; return False when over limit."""
    if limit < 1:
        return False
    window = max(1, int(window_sec))
    now = datetime.now(UTC)
    epoch = int(now.timestamp())
    window_start_ts = (epoch // window) * window
    window_start = datetime.fromtimestamp(window_start_ts, tz=UTC)
    bucket_key = f"{key}@{window_start_ts}"

    result = await db.execute(
        text(
            """
            INSERT INTO rate_limit_buckets (key, window_start, count, updated_at)
            VALUES (:key, :window_start, 1, :now)
            ON CONFLICT (key) DO UPDATE SET
                count = rate_limit_buckets.count + 1,
                updated_at = EXCLUDED.updated_at
            RETURNING count
            """
        ),
        {"key": bucket_key[:255], "window_start": window_start, "now": now},
    )
    count = int(result.scalar_one())
    return count <= limit


async def prune_old_buckets(db: AsyncSession, *, older_than_hours: int = 48) -> int:
    cutoff = datetime.now(UTC) - timedelta(hours=older_than_hours)
    result = await db.execute(
        text("DELETE FROM rate_limit_buckets WHERE updated_at < :cutoff"),
        {"cutoff": cutoff},
    )
    return int(result.rowcount or 0)
