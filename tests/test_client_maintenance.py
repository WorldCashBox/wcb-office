"""Maintenance: real SQL/API, ACL, recurrence and retry safety."""
from datetime import date
import importlib
import io

from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import inspect

from tests.test_clients import ClientsCase
from app.routers.client_maintenance import next_occurrence


class MaintenanceTests(ClientsCase):
    async def test_migration_upgrade_downgrade_and_postgres_ddl(self):
        migration = importlib.import_module("migrations.versions.0013_client_maintenance")
        def cycle(conn):
            from app.models import ClientMaintenancePlan, ClientMaintenanceCompletion
            from app.models import ClientMaintenanceIssue
            ClientMaintenanceIssue.__table__.drop(conn)
            for model in (ClientMaintenanceCompletion, ClientMaintenancePlan):
                model.__table__.drop(conn)
            with Operations.context(MigrationContext.configure(conn)):
                migration.upgrade()
                schema = inspect(conn)
                for model in (ClientMaintenancePlan, ClientMaintenanceCompletion):
                    # 0013 is the manual baseline; automation columns arrive in 0014.
                    columns = set(model.__table__.columns.keys()) - ({"auto_tasks", "department", "automation_by", "automation_error", "task_options"} if model is ClientMaintenancePlan else set())
                    self.assertEqual({c["name"] for c in schema.get_columns(model.__tablename__)}, columns)
                migration.downgrade()
                self.assertNotIn("client_maintenance_plans", inspect(conn).get_table_names())
                self.assertIn("clients", inspect(conn).get_table_names())
                migration.upgrade()
        async with self.w.engine.begin() as conn:
            await conn.run_sync(cycle)
        output = io.StringIO()
        ctx = MigrationContext.configure(dialect_name="postgresql", opts={"as_sql": True, "output_buffer": output})
        with Operations.context(ctx):
            migration.upgrade()
            migration.downgrade()
        self.assertIn("checklist JSONB NOT NULL", output.getvalue())
        self.assertIn("uq_maintenance_completion_date", output.getvalue())

    async def plan(self, **kw):
        c = await self.make()
        body = {"client_id": c["id"], "title": "ТО кассы", "next_date": "2024-01-31",
                "interval_months": 1, "checklist": ["Проверить печать"], **kw}
        r = await self.w.call("anna", "POST", "/client-maintenance", json=body)
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()

    async def finish(self, p, **kw):
        return await self.w.call("anna", "POST", f"/client-maintenance/{p['id']}/complete", json={
            "version": p["version"], "scheduled_date": p["next_date"], "completed_date": "2024-02-02", "checked": [0], **kw})

    async def test_month_end_anchor_leap_year_and_late_completion(self):
        p = await self.plan()
        r = await self.finish(p)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["next_date"], "2024-02-29")
        r = await self.finish(r.json(), completed_date="2024-03-03")
        self.assertEqual(r.json()["next_date"], "2024-03-31")
        self.assertEqual(next_occurrence(date(2024, 2, 29), 12, 29), date(2025, 2, 28))
        self.assertEqual(next_occurrence(date(2024, 11, 30), 3, 31), date(2025, 2, 28))

    async def test_retry_cannot_complete_twice_and_snapshot_survives_edit(self):
        p = await self.plan()
        self.assertEqual((await self.finish(p)).status_code, 200)
        self.assertEqual((await self.finish(p)).status_code, 409)
        current = (await self.w.call("anna", "GET", "/client-maintenance")).json()["items"][0]
        r = await self.w.call("anna", "PUT", f"/client-maintenance/{p['id']}", json={
            **{k: current[k] for k in ("client_id", "next_date", "version")}, "title": "Новое название", "interval_months": 1})
        self.assertEqual(r.status_code, 200, r.text)
        history = (await self.w.call("anna", "GET", f"/client-maintenance/{p['id']}/history")).json()
        self.assertEqual(history["total"], 1)
        self.assertEqual(history["items"][0]["snapshot"]["title"], "ТО кассы")
        self.assertEqual(history["items"][0]["snapshot"]["checklist"], ["Проверить печать"])
        rewind = {"client_id": p["client_id"], "title": "ТО", "next_date": p["next_date"], "version": r.json()["version"]}
        self.assertEqual((await self.w.call("anna", "PUT", f"/client-maintenance/{p['id']}", json=rewind)).status_code, 409)

    async def test_single_work_is_completed_and_cannot_complete_again(self):
        p = await self.plan(interval_months=0)
        r = await self.finish(p)
        self.assertEqual(r.json()["status"], "completed")
        self.assertEqual((await self.w.call("anna", "GET", "/client-maintenance")).json()["total"], 0)
        self.assertEqual((await self.finish(r.json())).status_code, 409)

    async def test_engineer_other_org_and_restricted_manager_cannot_read_or_mutate(self):
        p = await self.plan()
        for who, expected in (("eugene", 403), ("zoe", 404)):
            r = await self.w.call(who, "GET", f"/client-maintenance/{p['id']}/history")
            self.assertEqual(r.status_code, expected, r.text)
            r = await self.w.call(who, "POST", f"/client-maintenance/{p['id']}/complete", json={
                "version": 1, "scheduled_date": p["next_date"], "completed_date": "2024-01-31", "checked": [0]})
            self.assertEqual(r.status_code, expected, r.text)
        self.assertEqual((await self.w.call("zoe", "GET", "/client-maintenance")).json()["total"], 0)
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})
        self.assertEqual((await self.w.call("boris", "GET", "/client-maintenance")).json()["total"], 0)
        self.assertEqual((await self.w.call("boris", "GET", f"/client-maintenance/{p['id']}/history")).status_code, 404)
        # Read-only grants must not turn into schedule editing rights.
        grant = await self.w.call("lena", "POST", f"/clients/{p['client_id']}/access", json={"user_id": self.w.users["boris"].id, "level": "read"})
        self.assertEqual(grant.status_code, 201, grant.text)
        self.assertEqual((await self.w.call("boris", "GET", "/client-maintenance")).json()["total"], 1)
        r = await self.w.call("boris", "POST", f"/client-maintenance/{p['id']}/complete", json={
            "version": 1, "scheduled_date": p["next_date"], "completed_date": "2024-01-31", "checked": [0]})
        self.assertEqual(r.status_code, 403)

    async def test_foreign_equipment_and_responsible_rejected(self):
        other = await self.make()
        equipment = (await self.w.call("anna", "POST", f"/clients/{other['id']}/equipment", json={"name": "Чужая касса"})).json()
        c = await self.make()
        body = {"client_id": c["id"], "title": "ТО", "next_date": "2026-12-01"}
        r = await self.w.call("anna", "POST", "/client-maintenance", json={**body, "equipment_id": equipment["id"]})
        self.assertEqual(r.status_code, 404)
        r = await self.w.call("anna", "POST", "/client-maintenance", json={**body, "responsible_id": self.w.users["zoe"].id})
        self.assertEqual(r.status_code, 422)
        r = await self.w.call("anna", "POST", "/client-maintenance", json={**body, "equipment_id": "invalid"})
        self.assertEqual(r.status_code, 422)
        r = await self.w.call("anna", "GET", "/client-maintenance/invalid/history")
        self.assertEqual(r.status_code, 422)

    async def test_stale_edit_paused_work_and_incomplete_checklist(self):
        p = await self.plan()
        self.assertEqual((await self.finish(p, checked=[])).status_code, 422)
        self.assertEqual((await self.finish(p, completed_date="2099-01-01")).status_code, 422)
        edit = {k: p[k] for k in ("client_id", "title", "next_date", "interval_months", "checklist", "version")}
        edit["status"] = "paused"
        url = f"/client-maintenance/{p['id']}"
        r = await self.w.call("anna", "PUT", url, json=edit)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual((await self.w.call("anna", "PUT", url, json=edit)).status_code, 409)
        self.assertEqual((await self.finish(r.json())).status_code, 409)

    async def test_list_filters_pagination_and_soft_deleted_client(self):
        p = await self.plan()
        await self.plan(title="Другая работа")
        data = (await self.w.call("anna", "GET", "/client-maintenance?limit=1")).json()
        self.assertEqual((data["total"], len(data["items"])), (2, 1))
        self.assertEqual((await self.w.call("anna", "GET", "/client-maintenance?due_before=2023-01-01")).json()["total"], 0)
        await self.w.call("anna", "DELETE", f"/clients/{p['client_id']}")
        self.assertEqual((await self.w.call("anna", "GET", "/client-maintenance")).json()["total"], 1)
        self.assertEqual((await self.w.call("anna", "GET", f"/client-maintenance/{p['id']}/history")).status_code, 404)
