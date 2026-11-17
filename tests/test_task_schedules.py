"""Recurring Tasks are usable without CRM; existing outbox still owns issuance."""
from sqlalchemy import select
from tests.test_maintenance_automation import AutomationTests
from app.models import ClientMaintenancePlan as Plan, ClientMaintenanceCompletion as Completion

class RecurrenceTests(AutomationTests):
    async def schedule(self,user="eugene",**extra):
        r=await self.w.call(user,"POST","/task-schedules",json={"title":"Recurring task","next_date":"2026-11-17",
            "interval_months":1,"prepare_days":0,"responsible_id":self.w.users["eugene"].id,
            "department":"engineering","checklist":["Check"],"task_options":{"priority":5,"estimateMin":30,
                "assigneeIds":[self.w.users["eugene"].id]},**extra})
        self.assertEqual(r.status_code,201,r.text)
        return r.json()

    async def test_task_without_client_issues_completes_and_repeats_once(self):
        p=await self.schedule()
        self.assertIsNone(p["client_id"])
        await self.run_worker()
        self.assertEqual(len(self.delivered),1)
        payload=next(iter(self.delivered.values()))
        self.assertIsNone(payload["clientId"])
        self.assertEqual(payload["options"]["priority"],5)
        self.assertEqual(payload["options"]["estimateMin"],30)
        self.assertIn("/tasks?view=recurring",payload["description"])
        self.result_state="done"
        await self.run_worker()
        await self.run_worker()
        async with self.w.sessions() as db:
            row=await db.get(Plan,p["id"])
            self.assertEqual(row.next_date.isoformat(),"2026-12-17")
        self.assertEqual(await self.count(Completion),1)
        h=await self.w.call("eugene","GET",f"/task-schedules/{p['id']}/history")
        self.assertEqual(h.status_code,200,h.text)
        self.assertEqual(len(h.json()["items"]),1)

    async def test_tenant_and_department_scope_and_client_acl(self):
        p=await self.schedule()
        self.assertEqual((await self.w.call("zoe","GET","/task-schedules")).json()["total"],0)
        self.assertEqual((await self.w.call("zoe","GET",f"/task-schedules/{p['id']}/history")).status_code,404)
        self.assertEqual((await self.w.call("anna","GET","/task-schedules")).json()["total"],0)
        manager_plan=await self.schedule("anna")
        denied=await self.w.call("eugene","PATCH",f"/task-schedules/{manager_plan['id']}/state",json={"status":"paused","version":1})
        self.assertEqual(denied.status_code,403)
        c=await self.make()
        denied=await self.w.call("eugene","POST","/task-schedules",json={"title":"Invalid link","next_date":"2026-11-17",
            "client_id":c["id"],"department":"engineering","responsible_id":self.w.users["eugene"].id})
        self.assertIn(denied.status_code,(403,404))

    async def test_pause_resume_and_inflight_edit_protection(self):
        p=await self.schedule()
        r=await self.w.call("eugene","PATCH",f"/task-schedules/{p['id']}/state",json={"status":"paused","version":1})
        self.assertEqual(r.status_code,200,r.text)
        await self.run_worker()
        self.assertEqual(len(self.delivered),0)
        r=await self.w.call("eugene","PATCH",f"/task-schedules/{p['id']}/state",json={"status":"active","version":2})
        self.assertEqual(r.status_code,200,r.text)
        await self.run_worker()
        r=await self.w.call("eugene","PATCH",f"/task-schedules/{p['id']}/state",json={"status":"archived","version":3})
        self.assertEqual(r.status_code,409)
        r=await self.w.call("eugene","PATCH",f"/task-schedules/{p['id']}/state",json={"status":"paused","version":3})
        self.assertEqual(r.status_code,200,r.text)
        r=await self.w.call("eugene","PATCH",f"/task-schedules/{p['id']}/state",json={"status":"active","version":3})
        self.assertEqual(r.status_code,409)

    async def test_calendar_preserves_anchor_and_hides_paused_schedules(self):
        p = await self.schedule(next_date="2027-01-31")
        for month, expected in [(2, "2027-02-28"), (3, "2027-03-31")]:
            r = await self.w.call("eugene", "GET", f"/task-schedules/calendar/month?year=2027&month={month}")
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual([i["date"] for i in r.json()["items"]], [expected])
        await self.w.call("eugene", "PATCH", f"/task-schedules/{p['id']}/state",
                          json={"status":"paused", "version":1})
        r = await self.w.call("eugene", "GET", "/task-schedules/calendar/month?year=2027&month=2")
        self.assertEqual(r.json()["items"], [])

    async def test_calendar_issued_occurrence_is_not_duplicated(self):
        await self.schedule()
        await self.run_worker()
        r = await self.w.call("eugene", "GET", "/task-schedules/calendar/month?year=2026&month=11")
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["items"], [])
        r = await self.w.call("eugene", "GET", "/task-schedules/calendar/month?year=2026&month=12")
        self.assertEqual(len(r.json()["items"]), 1)
