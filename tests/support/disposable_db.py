"""Guards and helpers for disposable Postgres used only by integration tests."""

from __future__ import annotations

import asyncio
import os
import subprocess
import time
from urllib.parse import urlparse

DISPOSABLE_HOST_PORT = "5435"
DISPOSABLE_DB_NAME = "wcb_office_test"
DISPOSABLE_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
DISPOSABLE_URL = (
    f"postgresql+asyncpg://office:office@127.0.0.1:{DISPOSABLE_HOST_PORT}/{DISPOSABLE_DB_NAME}"
)
CONTAINER_NAME = "wcb-office-slice02a-test-pg"


def _parse_database_url(url: str):
    lowered = (url or "").lower().replace("postgresql+asyncpg://", "postgresql://", 1)
    return urlparse(lowered)


def describe_database_url_safe(url: str) -> str:
    """Host/port/db only — never password or full DSN."""
    parsed = _parse_database_url(url)
    host = parsed.hostname or ""
    port = str(parsed.port or "")
    db_name = (parsed.path or "").lstrip("/")
    return f"host={host!r} port={port!r} db={db_name!r}"


def is_disposable_database_url(url: str) -> bool:
    """True only for loopback disposable test DB (never prod/dev office or sites DB)."""
    if not url:
        return False
    parsed = _parse_database_url(url)
    host = (parsed.hostname or "").lower()
    # urlparse may leave brackets on IPv6; normalize.
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    db_name = (parsed.path or "").lstrip("/")
    port = str(parsed.port or "")
    return (
        host in DISPOSABLE_LOOPBACK_HOSTS
        and port == DISPOSABLE_HOST_PORT
        and db_name == DISPOSABLE_DB_NAME
    )


def assert_disposable_database_url(url: str) -> str:
    if not is_disposable_database_url(url):
        raise RuntimeError(
            "Refusing to run DB tests: DATABASE_URL is not the disposable loopback "
            f"test database (required port={DISPOSABLE_HOST_PORT} "
            f"db={DISPOSABLE_DB_NAME} on loopback). Got {describe_database_url_safe(url)}"
        )
    return url


def _docker_available() -> bool:
    try:
        subprocess.run(
            ["docker", "info"],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        return True
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return False


async def _wait_for_host_connection(url: str, *, timeout_s: float = 60.0) -> None:
    """Prove readiness via host-side asyncpg connection, not only in-container pg_isready."""
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    assert_disposable_database_url(url)
    deadline = time.time() + timeout_s
    last_err = ""
    while time.time() < deadline:
        engine = create_async_engine(url, echo=False, poolclass=NullPool)
        try:
            async with engine.connect() as conn:
                await conn.execute(text("SELECT 1"))
            return
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            await asyncio.sleep(0.5)
        finally:
            await engine.dispose()
    raise RuntimeError(
        f"Disposable Postgres host URL not reachable after {timeout_s:.0f}s "
        f"({describe_database_url_safe(url)}): {last_err}"
    )


def start_disposable_postgres() -> str:
    """Start ephemeral Postgres on :5435 / wcb_office_test. Returns async DATABASE_URL."""
    if not _docker_available():
        raise RuntimeError("Docker is required for disposable PostgreSQL integration tests")

    subprocess.run(
        ["docker", "rm", "-f", CONTAINER_NAME],
        check=False,
        capture_output=True,
        text=True,
    )
    subprocess.run(
        [
            "docker",
            "run",
            "-d",
            "--rm",
            "--name",
            CONTAINER_NAME,
            "-e",
            "POSTGRES_USER=office",
            "-e",
            "POSTGRES_PASSWORD=office",
            "-e",
            f"POSTGRES_DB={DISPOSABLE_DB_NAME}",
            "-p",
            f"{DISPOSABLE_HOST_PORT}:5432",
            "postgres:16-alpine",
        ],
        check=True,
        capture_output=True,
        text=True,
    )

    url = DISPOSABLE_URL
    assert_disposable_database_url(url)
    try:
        asyncio.run(_wait_for_host_connection(url))
    except Exception:
        stop_disposable_postgres()
        raise

    os.environ["DATABASE_URL"] = url
    return url


def stop_disposable_postgres() -> None:
    """Remove only the exact disposable container name."""
    subprocess.run(
        ["docker", "rm", "-f", CONTAINER_NAME],
        check=False,
        capture_output=True,
        text=True,
    )
