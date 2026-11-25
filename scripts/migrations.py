"""Guarded Alembic helpers for Office schema migrations.

Commands (from repo root, with PYTHONPATH=apps/api):

  python scripts/migrations.py status
  python scripts/migrations.py check
  python scripts/migrations.py stamp --confirm
  python scripts/migrations.py upgrade
  python scripts/migrations.py heads

Never prints DATABASE_URL credentials — only host/port/db.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / "apps" / "api"
if str(API) not in sys.path:
    sys.path.insert(0, str(API))
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from alembic.autogenerate import compare_metadata  # noqa: E402
from alembic.config import Config  # noqa: E402
from alembic.runtime.migration import MigrationContext  # noqa: E402
from alembic.script import ScriptDirectory  # noqa: E402
from sqlalchemy import inspect, text  # noqa: E402
from sqlalchemy.ext.asyncio import create_async_engine  # noqa: E402

from app.config import settings  # noqa: E402
from app.models import Base  # noqa: E402

BASELINE_REVISION = "0001_current_schema"


def describe_database_url_safe(url: str) -> str:
    lowered = (url or "").lower().replace("postgresql+asyncpg://", "postgresql://", 1)
    parsed = urlparse(lowered)
    host = parsed.hostname or ""
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    port = str(parsed.port or "")
    db_name = (parsed.path or "").lstrip("/")
    return f"host={host!r} port={port!r} db={db_name!r}"


def alembic_config() -> Config:
    cfg = Config(str(ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", settings.database_url)
    return cfg


def current_heads() -> list[str]:
    script = ScriptDirectory.from_config(alembic_config())
    return list(script.get_heads())


def _run_alembic(*args: str) -> None:
    """Invoke alembic CLI in a fresh process to avoid nested asyncio.run()."""
    env = os.environ.copy()
    env["DATABASE_URL"] = settings.database_url
    env["PYTHONPATH"] = str(API) + os.pathsep + str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    result = subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=str(ROOT),
        env=env,
        capture_output=True,
        text=True,
    )
    if result.stdout.strip():
        print(result.stdout.rstrip())
    if result.returncode != 0:
        if result.stderr.strip():
            print(result.stderr.rstrip(), file=sys.stderr)
        raise SystemExit(result.returncode)


async def _classify_db() -> dict:
    """Return classification of the configured database (no secrets)."""
    url = settings.database_url
    engine = create_async_engine(url, echo=False)
    try:
        async with engine.connect() as conn:

            def _inspect(sync_conn):
                insp = inspect(sync_conn)
                tables = sorted(insp.get_table_names())
                has_version = "alembic_version" in tables
                version = None
                if has_version:
                    row = sync_conn.execute(text("SELECT version_num FROM alembic_version")).fetchone()
                    version = row[0] if row else None
                user_tables = [t for t in tables if t != "alembic_version"]
                return {
                    "tables": tables,
                    "user_tables": user_tables,
                    "has_version": has_version,
                    "version": version,
                    "empty": len(user_tables) == 0 and not has_version,
                }

            info = await conn.run_sync(_inspect)
            info["url_safe"] = describe_database_url_safe(url)
            info["heads"] = current_heads()
            return info
    finally:
        await engine.dispose()


def _diff_kind(item) -> str:
    """Alembic autogenerate tuple/list first element is the op kind."""
    if isinstance(item, (list, tuple)) and item:
        head = item[0]
        if isinstance(head, (list, tuple)) and head:
            return str(head[0])
        return str(head)
    return type(item).__name__


def _split_diffs(diffs: list) -> tuple[list, list]:
    """Structural vs server-default noise.

    Live DBs often lack SQLAlchemy Column.server_default while models use
    Python-side defaults — autogenerate reports modify_default. That is not
    a stamp blocker for Slice 0 baseline.
    """
    structural: list = []
    noise: list = []
    for item in diffs:
        kind = _diff_kind(item)
        if kind == "modify_default":
            noise.append(item)
        else:
            structural.append(item)
    return structural, noise


async def _schema_diff() -> list:
    """Compare live DB to Base.metadata. Empty list = exact match for migration purposes."""
    engine = create_async_engine(settings.database_url, echo=False)
    try:
        async with engine.connect() as conn:

            def _compare(sync_conn):
                context = MigrationContext.configure(
                    sync_conn,
                    opts={"compare_type": True, "compare_server_default": False},
                )
                return compare_metadata(context, Base.metadata)

            diffs = await conn.run_sync(_compare)
            return _without_desk_tables(diffs)
    finally:
        await engine.dispose()


def _without_desk_tables(diffs: list) -> list:
    """Desk tables live on their own metadata and are created by revision 0016.

    compare_metadata only knows Office models, so those tables look like extras.
    """
    def _mentions_desk_table(value) -> bool:
        """Recognize Alembic diff payloads for a table outside Office metadata."""
        if isinstance(value, str):
            return value.startswith("desk_")

        # remove_table carries a Table directly; index/constraint operations carry
        # the owning table through ``.table``.  Looking at the table avoids
        # mistaking an unrelated index whose name happens to contain ``desk``.
        if value.__class__.__name__ == "Table":
            return str(getattr(value, "name", "")).startswith("desk_")
        table = getattr(value, "table", None)
        if table is not None and str(getattr(table, "name", "")).startswith("desk_"):
            return True

        if isinstance(value, (list, tuple)):
            return any(_mentions_desk_table(part) for part in value[1:])
        return False

    return [item for item in diffs if not _mentions_desk_table(item)]


def _format_diff(diffs: list) -> str:
    if not diffs:
        return "(no differences)"
    lines = []
    for item in diffs[:50]:
        lines.append(f"  - {item!r}")
    if len(diffs) > 50:
        lines.append(f"  ... and {len(diffs) - 50} more")
    return "\n".join(lines)

async def cmd_status(_: argparse.Namespace) -> int:
    info = await _classify_db()
    print(f"database: {info['url_safe']}")
    print(f"heads: {', '.join(info['heads']) or '(none)'}")
    if info["empty"]:
        print("state: empty (no user tables, no alembic_version)")
        print("next: alembic upgrade head  OR  python scripts/migrations.py upgrade")
        return 0
    if info["has_version"]:
        print(f"state: versioned ({info['version']})")
        if info["version"] in info["heads"]:
            print("head: yes")
        else:
            print("head: no — run upgrade")
        return 0
    print(f"state: unversioned ({len(info['user_tables'])} tables)")
    print("next: python scripts/migrations.py check")
    print("      then after backup: python scripts/migrations.py stamp --confirm")
    return 0


async def cmd_check(_: argparse.Namespace) -> int:
    info = await _classify_db()
    print(f"database: {info['url_safe']}")
    if info["empty"]:
        print("OK: empty database — use upgrade, do not stamp")
        return 0

    diffs = await _schema_diff()
    structural, noise = _split_diffs(diffs)
    if noise:
        print(f"note: ignoring {len(noise)} modify_default noise item(s)")

    if info["has_version"]:
        print(f"OK: already versioned at {info['version']}")
        if structural:
            print("WARN: structural schema differs from models:")
            print(_format_diff(structural))
            return 2
        print("OK: schema matches Base.metadata (structural)")
        return 0

    if structural:
        print("FAIL: unversioned database schema does not match Base.metadata")
        print(_format_diff(structural))
        print("Next: python scripts/migrations.py bootstrap-schema")
        print("      then re-check, then stamp --confirm after backup.")
        return 1
    print("OK: unversioned schema matches Base.metadata — safe to stamp after backup")
    print("Run: python scripts/migrations.py stamp --confirm")
    return 0


async def cmd_bootstrap_schema(_: argparse.Namespace) -> int:
    """One-time create_all for unversioned DBs lagging models (e.g. missing deals).

    Refused on versioned DBs — after stamp, only Alembic revisions apply DDL.
    """
    info = await _classify_db()
    print(f"database: {info['url_safe']}")
    if info["empty"]:
        print("FAIL: empty database — use upgrade, not bootstrap-schema")
        return 1
    if info["has_version"]:
        print(f"FAIL: already versioned at {info['version']} — refuse create_all")
        return 1

    engine = create_async_engine(settings.database_url, echo=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    finally:
        await engine.dispose()

    diffs = await _schema_diff()
    structural, noise = _split_diffs(diffs)
    if noise:
        print(f"note: ignoring {len(noise)} modify_default noise item(s)")
    if structural:
        print("FAIL: after create_all, structural drift remains:")
        print(_format_diff(structural))
        return 1
    print("OK: bootstrap-schema applied create_all; structural match")
    print("Next after backup: python scripts/migrations.py stamp --confirm")
    return 0

async def cmd_stamp(args: argparse.Namespace) -> int:
    if not args.confirm:
        print("Refusing stamp without --confirm")
        print("After dated off-host backup and successful check, re-run with --confirm")
        return 1

    info = await _classify_db()
    print(f"database: {info['url_safe']}")
    if info["empty"]:
        print("FAIL: empty database — use upgrade, not stamp")
        return 1
    if info["has_version"]:
        print(f"FAIL: already versioned at {info['version']} — refuse re-stamp")
        return 1

    diffs = await _schema_diff()
    structural, noise = _split_diffs(diffs)
    if noise:
        print(f"note: ignoring {len(noise)} modify_default noise item(s)")
    if structural:
        print("FAIL: schema drift — refuse stamp")
        print(_format_diff(structural))
        print("Try: python scripts/migrations.py bootstrap-schema")
        return 1

    revision = args.revision
    if not revision:
        heads = current_heads()
        if len(heads) != 1:
            print(f"FAIL: need --revision when heads != 1; heads={heads}")
            return 1
        revision = heads[0]
    else:
        heads = current_heads()
        if revision not in heads and revision != BASELINE_REVISION:
            # Allow stamping any known revision id from script directory
            script = ScriptDirectory.from_config(alembic_config())
            if script.get_revision(revision) is None:
                print(f"FAIL: unknown revision {revision!r}; heads={heads}")
                return 1

    _run_alembic("stamp", revision)
    print(f"OK: stamped {revision} (alembic_version only; no DDL applied)")
    return 0

async def cmd_upgrade(_: argparse.Namespace) -> int:
    info = await _classify_db()
    print(f"database: {info['url_safe']}")
    if info["user_tables"] and not info["has_version"]:
        print("FAIL: non-empty unversioned database")
        print("Run check + stamp after backup before upgrade.")
        return 1
    _run_alembic("upgrade", "head")
    print("OK: alembic upgrade head")
    return 0


def cmd_heads(_: argparse.Namespace) -> int:
    heads = current_heads()
    print("\n".join(heads) if heads else "(no heads)")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Office Alembic migration helpers")
    sub = parser.add_subparsers(dest="command", required=True)

    p_status = sub.add_parser("status", help="Classify database migration state")
    p_status.set_defaults(func=lambda a: asyncio.run(cmd_status(a)))

    p_check = sub.add_parser("check", help="Compare live schema to models")
    p_check.set_defaults(func=lambda a: asyncio.run(cmd_check(a)))

    p_boot = sub.add_parser(
        "bootstrap-schema",
        help="One-time create_all on unversioned DB to catch up models (refuse if versioned)",
    )
    p_boot.set_defaults(func=lambda a: asyncio.run(cmd_bootstrap_schema(a)))

    p_stamp = sub.add_parser("stamp", help="One-time stamp of matching unversioned DB")
    p_stamp.add_argument("--confirm", action="store_true", help="Required to apply stamp")
    p_stamp.add_argument(
        "--revision",
        default=None,
        help="Revision to stamp (default: current head)",
    )
    p_stamp.set_defaults(func=lambda a: asyncio.run(cmd_stamp(a)))

    p_upgrade = sub.add_parser(
        "upgrade", help="alembic upgrade head (refuses unversioned non-empty)"
    )
    p_upgrade.set_defaults(func=lambda a: asyncio.run(cmd_upgrade(a)))

    p_heads = sub.add_parser("heads", help="Show Alembic heads")
    p_heads.set_defaults(func=cmd_heads)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
