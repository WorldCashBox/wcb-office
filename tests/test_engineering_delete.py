"""Удаление заявки инженерного отдела."""

import sys
import unittest
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))

import httpx
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app import models as m
from app.database import get_db
from app.dependencies import get_current_user
from app.desk import models as desk
from app.desk.base import Base as DeskBase
from app.routers import engineering


@compiles(JSONB, "sqlite")
def sqlite_json(*args, **kwargs):
    return "JSON"


OFFICE_TABLES = [
    m.User,
    m.EngineeringJob,
    m.EngineeringComment,
    m.EngineeringSpecLine,
    m.FileLink,
    m.StoredFile,
]
DESK_TABLES = [desk.Organization, desk.Pipeline, desk.Stage, desk.Lead]


class EngineeringDeleteTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite://", poolclass=StaticPool)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.engine.begin() as conn:
            await conn.run_sync(lambda c: m.Base.metadata.create_all(c, tables=[t.__table__ for t in OFFICE_TABLES]))
            await conn.run_sync(lambda c: DeskBase.metadata.create_all(c, tables=[t.__table__ for t in DESK_TABLES]))
        self.app = FastAPI()
        self.app.include_router(engineering.router, prefix="/api/v1")

        async def db():
            async with self.sessions() as session:
                yield session

        self.app.dependency_overrides[get_db] = db
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app),
            base_url="http://test",
            trust_env=False,
        )
        async with self.sessions() as db:
            self.admin = m.User(
                email="admin@example.test",
                name="Admin",
                role="admin",
                org_id="wcb",
                password_hash="unused",
                modules=["board"],
            )
            self.engineer = m.User(
                email="eng@example.test",
                name="Engineer",
                role="manager",
                org_id="wcb",
                password_hash="unused",
                modules=["board"],
            )
            db.add_all([self.admin, self.engineer])
            await db.flush()
            self.job = m.EngineeringJob(
                id=str(uuid4()),
                org_id="wcb",
                card_id="crm-lead-1-abc",
                title="Лишняя заявка",
                kind="repair",
                status="pool",
            )
            self.keep = m.EngineeringJob(
                id=str(uuid4()),
                org_id="wcb",
                card_id="eng-keep",
                title="Нужная заявка",
                kind="diagnostics",
                status="pool",
            )
            db.add_all([self.job, self.keep])
            org = desk.Organization(id="desk-org", slug="wcb", name="WCB")
            pipeline = desk.Pipeline(id="pipe-1", org_id=org.id, name="Продажи")
            stage = desk.Stage(id="stage-1", pipeline_id=pipeline.id, name="Новая")
            lead = desk.Lead(
                id="lead-1",
                org_id=org.id,
                pipeline_id=pipeline.id,
                stage_id=stage.id,
                fields={"engJobId": self.job.id, "engJobs": [{"id": self.job.id, "title": self.job.title}]},
            )
            db.add_all([org, pipeline, stage, lead])
            await db.commit()
        self.current = self.admin
        self.app.dependency_overrides[get_current_user] = lambda: self.current

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.engine.dispose()

    async def test_manager_cannot_delete_job(self):
        self.current = self.engineer
        res = await self.client.delete(f"/api/v1/engineering/jobs/{self.job.id}")
        self.assertEqual(res.status_code, 403, res.text)
        async with self.sessions() as db:
            row = await db.get(m.EngineeringJob, self.job.id)
            self.assertIsNotNone(row)

    async def test_admin_deletes_job_and_unlinks_deal(self):
        res = await self.client.delete(f"/api/v1/engineering/jobs/{self.job.id}")
        self.assertEqual(res.status_code, 200, res.text)
        self.assertEqual(res.json()["cardId"], "crm-lead-1-abc")
        async with self.sessions() as db:
            self.assertIsNone(await db.get(m.EngineeringJob, self.job.id))
            self.assertIsNotNone(await db.get(m.EngineeringJob, self.keep.id))
            lead = await db.get(desk.Lead, "lead-1")
            self.assertEqual(lead.fields.get("engJobs"), [])
            self.assertFalse(lead.fields.get("engJobId"))

    async def test_admin_deletes_job_by_card(self):
        res = await self.client.delete("/api/v1/engineering/jobs/by-card/eng-keep")
        self.assertEqual(res.status_code, 200, res.text)
        async with self.sessions() as db:
            left = (await db.execute(select(m.EngineeringJob.id))).scalars().all()
            self.assertEqual(left, [self.job.id])
