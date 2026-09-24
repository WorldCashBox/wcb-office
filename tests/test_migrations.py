"""Migration foundation tests — disposable Postgres only."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from tests.support.disposable_db import (  # noqa: E402
    DISPOSABLE_URL,
    assert_disposable_database_url,
    start_disposable_postgres,
    stop_disposable_postgres,
)


def _docker_ok() -> bool:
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


@unittest.skipUnless(_docker_ok(), "Docker required for migration integration tests")
class MigrationFoundationTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.db_url = start_disposable_postgres()
        assert_disposable_database_url(cls.db_url)
        os.environ["DATABASE_URL"] = cls.db_url
        # Reload settings after env change
        from app import config as config_mod

        config_mod.settings = config_mod.Settings()

    @classmethod
    def tearDownClass(cls) -> None:
        stop_disposable_postgres()

    def _run_migrations_cli(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["DATABASE_URL"] = self.db_url
        env["PYTHONPATH"] = str(ROOT / "apps" / "api") + os.pathsep + str(ROOT)
        return subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "migrations.py"), *args],
            cwd=str(ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )

    def _alembic(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["DATABASE_URL"] = self.db_url
        env["PYTHONPATH"] = str(ROOT / "apps" / "api") + os.pathsep + str(ROOT)
        return subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=str(ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
        )

    async def _truncate_all(self) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.begin() as conn:
                await conn.execute(text("DROP SCHEMA public CASCADE"))
                await conn.execute(text("CREATE SCHEMA public"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO office"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO public"))
        finally:
            await engine.dispose()

    async def test_fresh_upgrade_matches_metadata_and_is_idempotent(self) -> None:
        await self._truncate_all()
        up = self._run_migrations_cli("upgrade")
        self.assertEqual(up.returncode, 0, up.stdout + up.stderr)

        check = self._run_migrations_cli("check")
        self.assertEqual(check.returncode, 0, check.stdout + check.stderr)
        self.assertIn("already versioned", check.stdout)

        again = self._run_migrations_cli("upgrade")
        self.assertEqual(again.returncode, 0, again.stdout + again.stderr)

        # Autogenerate should report no ops (via check schema diff)
        from scripts.migrations import _schema_diff

        diffs = await _schema_diff()
        self.assertEqual(diffs, [], diffs)

    async def test_stamp_requires_match_and_confirm(self) -> None:
        await self._truncate_all()
        # Create schema without alembic_version via metadata.create_all
        from sqlalchemy.ext.asyncio import create_async_engine
        from app.models import Base

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
        finally:
            await engine.dispose()

        no_confirm = self._run_migrations_cli("stamp")
        self.assertNotEqual(no_confirm.returncode, 0)

        check = self._run_migrations_cli("check")
        self.assertEqual(check.returncode, 0, check.stdout + check.stderr)
        self.assertIn("safe to stamp", check.stdout)

        stamp = self._run_migrations_cli("stamp", "--confirm")
        self.assertEqual(stamp.returncode, 0, stamp.stdout + stamp.stderr)
        self.assertIn("stamped", stamp.stdout)

        # Re-stamp refused
        again = self._run_migrations_cli("stamp", "--confirm")
        self.assertNotEqual(again.returncode, 0)

    async def test_stamp_refuses_schema_drift(self) -> None:
        await self._truncate_all()
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import create_async_engine
        from app.models import Base

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await conn.execute(text("CREATE TABLE drift_marker (id INT PRIMARY KEY)"))
        finally:
            await engine.dispose()

        check = self._run_migrations_cli("check")
        self.assertEqual(check.returncode, 1, check.stdout + check.stderr)
        self.assertIn("does not match", check.stdout)

        stamp = self._run_migrations_cli("stamp", "--confirm")
        self.assertEqual(stamp.returncode, 1, stamp.stdout + stamp.stderr)
        self.assertIn("schema drift", stamp.stdout)

    async def test_upgrade_refuses_unversioned_nonempty(self) -> None:
        await self._truncate_all()
        from sqlalchemy.ext.asyncio import create_async_engine
        from app.models import Base

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
        finally:
            await engine.dispose()

        up = self._run_migrations_cli("upgrade")
        self.assertEqual(up.returncode, 1, up.stdout + up.stderr)
        self.assertIn("unversioned", up.stdout)

    async def test_downgrade_and_upgrade_on_disposable_only(self) -> None:
        await self._truncate_all()
        assert_disposable_database_url(self.db_url)
        up = self._alembic("upgrade", "head")
        self.assertEqual(up.returncode, 0, up.stdout + up.stderr)
        down = self._alembic("downgrade", "base")
        self.assertEqual(down.returncode, 0, down.stdout + down.stderr)
        up2 = self._alembic("upgrade", "head")
        self.assertEqual(up2.returncode, 0, up2.stdout + up2.stderr)

    async def test_control_plane_revision_on_top_of_baseline(self) -> None:
        """0002 applies over 0001; downgrade to 0001 drops only control-plane tables."""
        await self._truncate_all()
        assert_disposable_database_url(self.db_url)

        to_baseline = self._alembic("upgrade", "0001_current_schema")
        self.assertEqual(to_baseline.returncode, 0, to_baseline.stdout + to_baseline.stderr)

        from sqlalchemy import inspect, text
        from sqlalchemy.ext.asyncio import create_async_engine

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.connect() as conn:

                def _tables(sync_conn):
                    return set(inspect(sync_conn).get_table_names())

                tables_at_0001 = await conn.run_sync(_tables)
        finally:
            await engine.dispose()

        self.assertNotIn("organizations", tables_at_0001)
        self.assertIn("users", tables_at_0001)

        to_head = self._alembic("upgrade", "head")
        self.assertEqual(to_head.returncode, 0, to_head.stdout + to_head.stderr)

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.connect() as conn:
                version = (
                    await conn.execute(text("SELECT version_num FROM alembic_version"))
                ).scalar_one()
                tables_at_head = await conn.run_sync(
                    lambda c: set(inspect(c).get_table_names())
                )
        finally:
            await engine.dispose()

        self.assertEqual(version, "0002_control_plane")
        for name in (
            "organizations",
            "organization_memberships",
            "membership_module_grants",
            "external_identities",
            "capabilities",
            "offerings",
            "offering_items",
            "organization_subscriptions",
            "organization_entitlements",
            "sessions",
            "signup_requests",
            "password_reset_tokens",
            "organization_invitations",
        ):
            self.assertIn(name, tables_at_head)

        check = self._run_migrations_cli("check")
        self.assertEqual(check.returncode, 0, check.stdout + check.stderr)

        down_one = self._alembic("downgrade", "0001_current_schema")
        self.assertEqual(down_one.returncode, 0, down_one.stdout + down_one.stderr)

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.connect() as conn:
                version = (
                    await conn.execute(text("SELECT version_num FROM alembic_version"))
                ).scalar_one()
                tables_after = await conn.run_sync(
                    lambda c: set(inspect(c).get_table_names())
                )
        finally:
            await engine.dispose()

        self.assertEqual(version, "0001_current_schema")
        self.assertNotIn("organizations", tables_after)
        self.assertIn("users", tables_after)

        # Round-trip back to head stays clean
        up_again = self._alembic("upgrade", "head")
        self.assertEqual(up_again.returncode, 0, up_again.stdout + up_again.stderr)
        check2 = self._run_migrations_cli("check")
        self.assertEqual(check2.returncode, 0, check2.stdout + check2.stderr)


class MigrationCliSafetyUnitTests(unittest.TestCase):
    def test_describe_omits_credentials(self) -> None:
        from scripts.migrations import describe_database_url_safe

        desc = describe_database_url_safe(
            "postgresql+asyncpg://office:s3cret@127.0.0.1:5435/wcb_office_test"
        )
        self.assertNotIn("s3cret", desc)
        self.assertNotIn("office:", desc)
        self.assertIn("127.0.0.1", desc)
        self.assertIn("5435", desc)

    def test_disposable_url_constant(self) -> None:
        assert_disposable_database_url(DISPOSABLE_URL)


if __name__ == "__main__":
    unittest.main()
