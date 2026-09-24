"""Slice 3 dual-read: pure compare + disposable Postgres cases."""

from __future__ import annotations

import os
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from app.tenant import (  # noqa: E402
    MISMATCH_MISSING_MEMBERSHIP,
    MISMATCH_MISSING_ORG,
    MISMATCH_MODULE_LOSS,
    MISMATCH_ROLE,
    TenantContext,
    compare_legacy_vs_tenant,
    roles_compatible,
)
from tests.support.disposable_db import (  # noqa: E402
    assert_disposable_database_url,
    start_disposable_postgres,
    stop_disposable_postgres,
)


class DualReadCompareUnitTests(unittest.TestCase):
    def test_roles_admin_compatible_with_owner(self) -> None:
        self.assertTrue(roles_compatible("admin", "owner"))
        self.assertTrue(roles_compatible("admin", "admin"))
        self.assertFalse(roles_compatible("admin", "manager"))
        self.assertTrue(roles_compatible("manager", "manager"))
        self.assertFalse(roles_compatible("manager", "viewer"))

    def test_compare_match(self) -> None:
        user = SimpleNamespace(role="admin", modules=["board", "knowledge"], org_id="wcb")
        ctx = TenantContext(
            user=user,  # type: ignore[arg-type]
            organization=SimpleNamespace(id="o1"),  # type: ignore[arg-type]
            membership=SimpleNamespace(role="owner"),  # type: ignore[arg-type]
            subscription=SimpleNamespace(status="active"),  # type: ignore[arg-type]
            role="owner",
            modules=["board", "knowledge", "content"],
        )
        self.assertEqual(compare_legacy_vs_tenant(user, ctx), [])  # type: ignore[arg-type]

    def test_compare_module_loss(self) -> None:
        user = SimpleNamespace(role="manager", modules=["board", "knowledge"], org_id="wcb")
        ctx = TenantContext(
            user=user,  # type: ignore[arg-type]
            organization=SimpleNamespace(id="o1"),  # type: ignore[arg-type]
            membership=SimpleNamespace(role="manager"),  # type: ignore[arg-type]
            subscription=SimpleNamespace(status="active"),  # type: ignore[arg-type]
            role="manager",
            modules=["board"],
        )
        self.assertEqual(
            compare_legacy_vs_tenant(user, ctx),  # type: ignore[arg-type]
            [MISMATCH_MODULE_LOSS],
        )

    def test_compare_missing_membership(self) -> None:
        user = SimpleNamespace(role="admin", modules=["board"], org_id="wcb")
        ctx = TenantContext(
            user=user,  # type: ignore[arg-type]
            organization=SimpleNamespace(id="o1"),  # type: ignore[arg-type]
        )
        self.assertEqual(
            compare_legacy_vs_tenant(user, ctx),  # type: ignore[arg-type]
            [MISMATCH_MISSING_MEMBERSHIP],
        )

    def test_compare_missing_org(self) -> None:
        user = SimpleNamespace(role="admin", modules=[], org_id="wcb")
        ctx = TenantContext(user=user)  # type: ignore[arg-type]
        self.assertEqual(
            compare_legacy_vs_tenant(user, ctx),  # type: ignore[arg-type]
            [MISMATCH_MISSING_ORG],
        )

    def test_compare_role_mismatch(self) -> None:
        user = SimpleNamespace(role="viewer", modules=[], org_id="wcb")
        ctx = TenantContext(
            user=user,  # type: ignore[arg-type]
            organization=SimpleNamespace(id="o1"),  # type: ignore[arg-type]
            membership=SimpleNamespace(role="manager"),  # type: ignore[arg-type]
            subscription=SimpleNamespace(status="active"),  # type: ignore[arg-type]
            role="manager",
            modules=[],
        )
        self.assertIn(MISMATCH_ROLE, compare_legacy_vs_tenant(user, ctx))  # type: ignore[arg-type]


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


@unittest.skipUnless(_docker_ok(), "Docker required for dual-read integration tests")
class DualReadIntegrationTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.db_url = start_disposable_postgres()
        assert_disposable_database_url(cls.db_url)
        os.environ["DATABASE_URL"] = cls.db_url
        from app import config as config_mod

        config_mod.settings = config_mod.Settings()

    @classmethod
    def tearDownClass(cls) -> None:
        stop_disposable_postgres()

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

    async def _reset_schema(self) -> None:
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        from app import config as config_mod
        from app import database as db_mod

        config_mod.settings = config_mod.Settings()
        await db_mod.engine.dispose()

        engine = create_async_engine(self.db_url, echo=False)
        try:
            async with engine.begin() as conn:
                await conn.execute(text("DROP SCHEMA public CASCADE"))
                await conn.execute(text("CREATE SCHEMA public"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO office"))
                await conn.execute(text("GRANT ALL ON SCHEMA public TO public"))
        finally:
            await engine.dispose()

        up = self._alembic("upgrade", "head")
        self.assertEqual(up.returncode, 0, up.stdout + up.stderr)

        # Recreate app SessionLocal against a fresh pool (old connections die after DROP SCHEMA).
        from sqlalchemy.ext.asyncio import AsyncSession

        db_mod.engine = create_async_engine(self.db_url, echo=False)
        db_mod.SessionLocal = async_sessionmaker(
            db_mod.engine, class_=AsyncSession, expire_on_commit=False
        )

    async def test_backfill_user_has_no_mismatch(self) -> None:
        await self._reset_schema()
        from app.database import SessionLocal
        from app.models import User
        from app.security import hash_password
        from app.tenant import dual_read_mismatches
        from scripts.backfill_control_plane import run_backfill

        async with SessionLocal() as db:
            db.add(
                User(
                    email="admin@example.com",
                    password_hash=hash_password("test-password-12"),
                    name="Admin",
                    first_name="Admin",
                    role="admin",
                    org_id="wcb",
                    modules=["knowledge", "board"],
                )
            )
            await db.commit()

        self.assertEqual(await run_backfill(), 0)
        async with SessionLocal() as db:
            from sqlalchemy import select

            user = (
                await db.execute(select(User).where(User.email == "admin@example.com"))
            ).scalar_one()
            self.assertEqual(await dual_read_mismatches(db, user), [])

    async def test_module_outside_entitlement_is_mismatch(self) -> None:
        await self._reset_schema()
        from sqlalchemy import select

        from app.database import SessionLocal
        from app.models import OrganizationEntitlement, User
        from app.security import hash_password
        from app.tenant import MISMATCH_MODULE_LOSS, dual_read_mismatches
        from scripts.backfill_control_plane import run_backfill

        async with SessionLocal() as db:
            db.add(
                User(
                    email="mgr@example.com",
                    password_hash=hash_password("test-password-12"),
                    name="Mgr",
                    first_name="Mgr",
                    role="manager",
                    org_id="wcb",
                    modules=["board", "knowledge"],
                )
            )
            await db.commit()

        self.assertEqual(await run_backfill(), 0)

        async with SessionLocal() as db:
            # Strip knowledge entitlement so manager would lose it vs legacy modules.
            ents = list(
                (
                    await db.execute(
                        select(OrganizationEntitlement).where(
                            OrganizationEntitlement.capability_key == "knowledge"
                        )
                    )
                )
                .scalars()
                .all()
            )
            for ent in ents:
                await db.delete(ent)
            await db.commit()

            user = (
                await db.execute(select(User).where(User.email == "mgr@example.com"))
            ).scalar_one()
            codes = await dual_read_mismatches(db, user)
            self.assertIn(MISMATCH_MODULE_LOSS, codes)

    async def test_missing_membership_is_mismatch(self) -> None:
        await self._reset_schema()
        from sqlalchemy import select

        from app.database import SessionLocal
        from app.models import OrganizationMembership, User
        from app.security import hash_password
        from app.tenant import MISMATCH_MISSING_MEMBERSHIP, dual_read_mismatches
        from scripts.backfill_control_plane import run_backfill

        async with SessionLocal() as db:
            db.add(
                User(
                    email="solo@example.com",
                    password_hash=hash_password("test-password-12"),
                    name="Solo",
                    first_name="Solo",
                    role="admin",
                    org_id="wcb",
                    modules=["board"],
                )
            )
            await db.commit()

        self.assertEqual(await run_backfill(), 0)
        async with SessionLocal() as db:
            for m in (
                await db.execute(select(OrganizationMembership))
            ).scalars().all():
                await db.delete(m)
            await db.commit()
            user = (
                await db.execute(select(User).where(User.email == "solo@example.com"))
            ).scalar_one()
            codes = await dual_read_mismatches(db, user)
            self.assertEqual(codes, [MISMATCH_MISSING_MEMBERSHIP])

    async def test_flag_off_skips_without_error(self) -> None:
        from app import config as config_mod
        from app.tenant import maybe_log_dual_read

        config_mod.settings = config_mod.Settings(auth_dual_read=False)
        # No DB needed — flag off returns immediately.
        await maybe_log_dual_read(None, SimpleNamespace(id="x"))  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()
