"""SQL outbox, authorization revocation, reliable notifications and task reconciliation."""
from datetime import date, datetime, UTC
from unittest.mock import AsyncMock, patch
import importlib
import io

import httpx
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select, func, inspect

from tests.test_clients import ClientsCase
from app.models import ClientMaintenancePlan as Plan, ClientMaintenanceIssue as Issue
from app.models import ClientMaintenanceCompletion as Completion, Notification, OrganizationMembership
from app.services import maintenance, maintenance_worker as worker


class AutomationTests(ClientsCase):
    async def test_responsibles_are_scoped_to_department_and_live_membership(self):
        r = await self.w.call("anna", "GET", "/client-maintenance/responsibles?department=engineering")
        self.assertEqual(r.status_code, 200, r.text)
        ids = {person["id"] for person in r.json()}
        self.assertIn(self.w.users["eugene"].id, ids)
        self.assertNotIn(self.w.users["anna"].id, ids)
        async with self.w.sessions() as db:
            member = (await db.execute(select(OrganizationMembership).where(
                OrganizationMembership.user_id == self.w.users["eugene"].id))).scalar_one()
            member.status = "suspended"
            await db.commit()
        r = await self.w.call("anna", "GET", "/client-maintenance/responsibles?department=engineering")
        self.assertNotIn(self.w.users["eugene"].id, {p["id"] for p in r.json()})
        denied = await self.w.call("eugene", "GET", "/client-maintenance/responsibles?department=engineering")
        self.assertEqual(denied.status_code, 403)

    async def asyncSetUp(self):
        await super().asyncSetUp()
        # Fixture has no billing subsystem; membership, workspace, client ACL and SQL are real.
        self.entitled = patch.object(maintenance, "entitled_module_keys", AsyncMock(return_value={"clients", "board", "messages"}))
        async def modules(db, **kw):
            return ["clients", "board", "messages"]
        self.modules = patch.object(maintenance, "modules_for_membership", modules)
        self.entitled.start(); self.modules.start()
        self.addCleanup(self.entitled.stop); self.addCleanup(self.modules.stop)
        self.delivered = {}
        self.fail_after_create = False
        self.result_state = "open"
        self.transport = patch.object(worker, "task_call", self.remote)
        self.transport.start(); self.addCleanup(self.transport.stop)

    async def remote(self, issue, method):
        self.delivered.setdefault(issue.id, dict(issue.payload))
        if self.fail_after_create:
            self.fail_after_create = False
            raise httpx.ReadTimeout("response lost")
        return {"card_id":issue.id,"department":issue.payload["department"],"state":self.result_state,
            "completed_at":int(datetime(2026,11,17,6,tzinfo=UTC).timestamp()),"completed_by":self.w.users["eugene"].id}

    async def plan(self, **extra):
        c = await self.make()
        r = await self.w.call("anna", "POST", "/client-maintenance", json={"client_id":c["id"],"title":"ТО кассы",
            "next_date":"2026-11-17","prepare_days":3,"interval_months":1,"checklist":["Проверить печать"],
            "auto_tasks":True,"department":"engineering","responsible_id":self.w.users["eugene"].id, **extra})
        self.assertEqual(r.status_code,201,r.text)
        return r.json()

    async def run_worker(self, day="2026-11-17"):
        return await worker.sweep(self.w.sessions, date.fromisoformat(day))

    async def count(self, model):
        async with self.w.sessions() as db:
            return (await db.execute(select(func.count()).select_from(model))).scalar_one()

    async def test_prepare_threshold_lost_response_retry_and_notices_are_idempotent(self):
        p = await self.plan()
        await self.run_worker("2026-11-13")
        self.assertEqual(await self.count(Issue),0)
        self.fail_after_create = True
        self.assertEqual(await self.run_worker("2026-11-14"),1)
        self.assertEqual(await self.count(Issue),1)
        self.assertEqual(await self.count(Notification),0)
        self.assertEqual(await self.run_worker("2026-11-14"),0)
        await self.run_worker("2026-11-14")
        self.assertEqual(len(self.delivered),1)
        self.assertEqual(await self.count(Notification),2)
        await self.run_worker()
        await self.run_worker()
        self.assertEqual(await self.count(Notification),4)
        await self.run_worker("2026-11-18")
        await self.run_worker("2026-11-19")
        self.assertEqual(await self.count(Notification),6)
        listed = (await self.w.call("anna","GET","/client-maintenance")).json()["items"][0]
        self.assertEqual(listed["issue"]["status"],"issued")
        self.assertIn("/tasks?card=",listed["issue"]["task_url"])

    async def test_task_completion_advances_once_preserves_snapshots_and_notifies(self):
        p = await self.plan()
        await self.run_worker()
        self.result_state = "done"
        await self.run_worker()
        await self.run_worker()
        self.assertEqual(await self.count(Completion),1)
        self.assertEqual(await self.count(Issue),1)
        async with self.w.sessions() as db:
            plan = await db.get(Plan,p["id"])
            self.assertEqual(plan.next_date,date(2026,12,17))
            self.assertEqual(plan.version,2)
            h = (await db.execute(select(Completion))).scalar_one()
            self.assertEqual(h.recorded_by,self.w.users["eugene"].id)
            self.assertEqual(h.snapshot["source"],"tasks")
            self.assertEqual(h.snapshot["checklist"],["Проверить печать"])
        self.assertEqual(await self.count(Notification),6) # issued + due + done, two recipients

    async def test_revoked_responsible_cannot_receive_new_task_or_notification(self):
        await self.plan()
        async with self.w.sessions() as db:
            m = (await db.execute(select(OrganizationMembership).where(OrganizationMembership.user_id==self.w.users["eugene"].id))).scalar_one()
            m.status="revoked"
            await db.commit()
        self.assertEqual(await self.run_worker(),1)
        self.assertEqual(await self.count(Issue),0)
        self.assertEqual(self.delivered,{})
        self.assertEqual(await self.count(Notification),0)

    async def test_pause_blocks_first_delivery_and_issued_occurrence_blocks_manual_or_date_edit(self):
        p=await self.plan()
        async with self.w.sessions() as db:
            plan=await db.get(Plan,p["id"]); plan.status="paused"; await db.commit()
        await self.run_worker()
        self.assertEqual(await self.count(Issue),0)
        async with self.w.sessions() as db:
            plan=await db.get(Plan,p["id"]); plan.status="active"; await db.commit()
        await self.run_worker()
        r=await self.w.call("anna","POST",f"/client-maintenance/{p['id']}/complete",json={"version":1,"scheduled_date":p["next_date"],"completed_date":p["next_date"],"checked":[0]})
        self.assertEqual(r.status_code,409)
        r=await self.w.call("anna","PUT",f"/client-maintenance/{p['id']}",json={"client_id":p["client_id"],"title":"Changed","next_date":"2026-11-18","version":1})
        self.assertEqual(r.status_code,409)
        self.result_state="checklist_pending"
        await self.run_worker()
        self.assertEqual(await self.count(Completion),0)

    async def test_foreign_or_wrong_department_responsible_rejected(self):
        c=await self.make()
        for who in ("zoe","boris"):
            r=await self.w.call("anna","POST","/client-maintenance",json={"client_id":c["id"],"title":"ТО","next_date":"2026-11-17",
                "auto_tasks":True,"department":"engineering","responsible_id":self.w.users[who].id})
            self.assertEqual(r.status_code,422,r.text)

    async def test_migration_automation_roundtrip_and_postgres_ddl(self):
        migration=importlib.import_module("migrations.versions.0014_maintenance_automation")
        # SQLite cannot ADD a named FK; test actual roundtrip on PostgreSQL during release.
        output=io.StringIO()
        with Operations.context(MigrationContext.configure(dialect_name="postgresql",opts={"as_sql":True,"output_buffer":output})):
            migration.upgrade(); migration.downgrade()
        self.assertIn("uq_maintenance_issue_date",output.getvalue())
        self.assertIn("DEFAULT false",output.getvalue())
