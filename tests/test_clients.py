"""Clients module: permissions, visibility layer, custom fields, engineer view, CRUD."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

from tests.support.clients_world import World  # noqa: E402

CLIENTS = ["clients", "board"]


class ClientsCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.w = await World().start()
        await self.w.add_user("anna", workspace="manager", modules=CLIENTS)
        await self.w.add_user("boris", workspace="manager", modules=CLIENTS)
        await self.w.add_user("lena", workspace="leader", modules=CLIENTS + ["deals"], role="admin")
        await self.w.add_user("eugene", workspace="engineer", modules=["board"], role="viewer")
        await self.w.add_user("zoe", org="other", workspace="manager", modules=CLIENTS)

    async def asyncTearDown(self) -> None:
        await self.w.stop()

    async def make(self, user="anna", **extra) -> dict:
        body = {"name": "ООО Ромашка", "inn": "7707083893", **extra}
        r = await self.w.call(user, "POST", "/clients", json=body)
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()


class CrudAndIsolationTests(ClientsCase):
    async def test_create_sets_owner_and_writes_timeline(self):
        c = await self.make()
        self.assertEqual(c["owner_id"], self.w.users["anna"].id)
        self.assertEqual(c["source"], "manual")
        self.assertEqual(c["status"], "active")
        tl = (await self.w.call("anna", "GET", f"/clients/{c['id']}/interactions")).json()
        self.assertEqual([e["kind"] for e in tl], ["system"])

    async def test_engineer_without_module_is_forbidden(self):
        for method, url in (("GET", "/clients"), ("POST", "/clients")):
            r = await self.w.call("eugene", method, url, json={"name": "X"})
            self.assertEqual(r.status_code, 403, url)

    async def test_other_organization_is_isolated(self):
        c = await self.make()
        self.assertEqual((await self.w.call("zoe", "GET", "/clients")).json()["total"], 0)
        self.assertEqual((await self.w.call("zoe", "GET", f"/clients/{c['id']}")).status_code, 404)
        r = await self.w.call("zoe", "PATCH", f"/clients/{c['id']}", json={"name": "hack"})
        self.assertEqual(r.status_code, 404)

    async def test_inn_validation_matches_kind(self):
        bad = [
            {"name": "A", "inn": "123"},
            {"name": "A", "inn": "77070838ab"},
            {"name": "A", "kind": "ip", "inn": "7707083893"},
            {"name": "A", "kind": "legal", "inn": "770708389312"},
        ]
        for body in bad:
            r = await self.w.call("anna", "POST", "/clients", json=body)
            self.assertEqual(r.status_code, 422, body)
        ok = await self.w.call("anna", "POST", "/clients", json={"name": "ИП", "kind": "ip", "inn": "770708389312"})
        self.assertEqual(ok.status_code, 201)
        empty = await self.w.call("anna", "POST", "/clients", json={"name": "Без ИНН"})
        self.assertEqual(empty.status_code, 201)

    async def test_parent_must_be_same_org_and_not_self(self):
        a = await self.make()
        z = (await self.w.call("zoe", "POST", "/clients", json={"name": "Чужой"})).json()
        r = await self.w.call("anna", "POST", "/clients", json={"name": "Д", "parent_client_id": z["id"]})
        self.assertEqual(r.status_code, 422)
        r = await self.w.call("anna", "PATCH", f"/clients/{a['id']}", json={"parent_client_id": a["id"]})
        self.assertEqual(r.status_code, 422)
        child = await self.w.call("anna", "POST", "/clients", json={"name": "Д", "parent_client_id": a["id"]})
        self.assertEqual(child.status_code, 201)

    async def test_integration_source_external_id_unique_per_org(self):
        body = {"name": "СБИС-клиент", "source": "sbis", "external_id": "42"}
        self.assertEqual((await self.w.call("anna", "POST", "/clients", json=body)).status_code, 201)
        self.assertEqual((await self.w.call("anna", "POST", "/clients", json=body)).status_code, 409)
        self.assertEqual((await self.w.call("zoe", "POST", "/clients", json=body)).status_code, 201)

    async def test_patch_owner_change_is_logged_and_soft_delete_hides(self):
        c = await self.make()
        boris = self.w.users["boris"].id
        r = await self.w.call("anna", "PATCH", f"/clients/{c['id']}", json={"owner_id": boris, "status": "paused"})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["owner_id"], boris)
        tl = (await self.w.call("anna", "GET", f"/clients/{c['id']}/interactions")).json()
        self.assertTrue(any("owner" in (e["payload"] or {}).get("changed", []) for e in tl))
        # owner must be a member of the same org
        zoe = self.w.users["zoe"].id
        bad = await self.w.call("anna", "PATCH", f"/clients/{c['id']}", json={"owner_id": zoe})
        self.assertEqual(bad.status_code, 422)
        # delete: manager who is neither owner nor manage -> 403; owner ok
        self.assertEqual((await self.w.call("anna", "DELETE", f"/clients/{c['id']}")).status_code, 403)
        self.assertEqual((await self.w.call("boris", "DELETE", f"/clients/{c['id']}")).status_code, 204)
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{c['id']}")).status_code, 404)

    async def test_list_search_filters_and_paging(self):
        a = await self.make(name="Альфа", inn="7707083893")
        await self.make(name="Бета", inn="7728168971", status="lead")
        await self.make(name="Гамма", inn="5024002119", user="boris")
        await self.w.call(
            "anna", "POST", f"/clients/{a['id']}/contacts",
            json={"name": "Пётр Иванов", "channels": [{"kind": "phone", "value": "+7 (999) 123-45-67"}]},
        )

        async def ids(qs):
            r = await self.w.call("anna", "GET", f"/clients?{qs}")
            self.assertEqual(r.status_code, 200, r.text)
            return [i["name"] for i in r.json()["items"]], r.json()["total"]

        self.assertEqual((await ids("q=альф"))[0], ["Альфа"])
        self.assertEqual((await ids("q=7728"))[0], ["Бета"])
        self.assertEqual((await ids("q=Иванов"))[0], ["Альфа"])
        self.assertEqual((await ids("q=9991234567"))[0], ["Альфа"])
        self.assertEqual((await ids("status=lead"))[0], ["Бета"])
        self.assertEqual((await ids(f"owner_id={self.w.users['boris'].id}"))[0], ["Гамма"])
        names, total = await ids("limit=2&offset=0&sort=name")
        self.assertEqual((names, total), (["Альфа", "Бета"], 3))
        self.assertEqual((await ids("limit=2&offset=2&sort=name"))[0], ["Гамма"])
        self.assertEqual((await ids("sort=-name&limit=1"))[0], ["Гамма"])
        first = (await self.w.call("anna", "GET", "/clients?q=альф")).json()["items"][0]
        self.assertEqual(first["primary_contact"]["name"], "Пётр Иванов")


class ChildResourcesTests(ClientsCase):
    async def test_contacts_channels_and_single_primary(self):
        c = await self.make()
        base = f"/clients/{c['id']}/contacts"
        r1 = await self.w.call("anna", "POST", base, json={
            "name": "Мария", "is_primary": True,
            "channels": [{"kind": "phone", "value": "+79990000001"}, {"kind": "telegram", "value": "@m", "external_id": "tg:1"}],
        })
        self.assertEqual(r1.status_code, 201, r1.text)
        self.assertEqual(len(r1.json()["channels"]), 2)
        r2 = await self.w.call("anna", "POST", base, json={"name": "Олег", "is_primary": True})
        self.assertEqual(r2.status_code, 201)
        detail = (await self.w.call("anna", "GET", f"/clients/{c['id']}")).json()
        primaries = [x["name"] for x in detail["contacts"] if x["is_primary"]]
        self.assertEqual(primaries, ["Олег"])
        bad = await self.w.call("anna", "POST", base, json={"name": "X", "channels": [{"kind": "fax", "value": "1"}]})
        self.assertEqual(bad.status_code, 422)
        patched = await self.w.call("anna", "PATCH", f"{base}/{r1.json()['id']}", json={"channels": [{"kind": "email", "value": "m@x.ru"}]})
        self.assertEqual([ch["kind"] for ch in patched.json()["channels"]], ["email"])
        self.assertEqual((await self.w.call("anna", "DELETE", f"{base}/{r1.json()['id']}")).status_code, 204)

    async def test_deals_kind_status_and_summary(self):
        c = await self.make()
        base = f"/clients/{c['id']}/deals"
        bad = await self.w.call("anna", "POST", base, json={"title": "X", "kind": "upsell"})
        self.assertEqual(bad.status_code, 422)
        d1 = (await self.w.call("anna", "POST", base, json={"title": "Эватор", "kind": "new_product", "amount": 5000})).json()
        d2 = (await self.w.call("anna", "POST", base, json={"title": "Продление ОФД", "kind": "renewal", "amount": 3000})).json()
        won = await self.w.call("anna", "PATCH", f"{base}/{d1['id']}", json={"status": "won"})
        self.assertEqual(won.status_code, 200)
        self.assertIsNotNone(won.json()["closed_at"])
        detail = (await self.w.call("anna", "GET", f"/clients/{c['id']}")).json()
        self.assertEqual(detail["summary"]["deals_open"], 1)
        self.assertEqual(detail["summary"]["deals_won_amount"], 5000)
        listed = (await self.w.call("anna", "GET", base)).json()
        self.assertEqual({d["kind"] for d in listed}, {"new_product", "renewal"})
        tl = (await self.w.call("anna", "GET", f"/clients/{c['id']}/interactions")).json()
        self.assertTrue(any(e["kind"] == "system" and "Эватор" in e["body"] for e in tl))
        del d2

    async def test_timeline_manual_note_order_and_external_dedup(self):
        c = await self.make()
        base = f"/clients/{c['id']}/interactions"
        n = await self.w.call("anna", "POST", base, json={"kind": "note", "body": "Позвонить во вторник"})
        self.assertEqual(n.status_code, 201, n.text)
        self.assertEqual(n.json()["author_id"], self.w.users["anna"].id)
        call = {"kind": "call", "source": "telephony", "external_id": "call-1", "body": "Входящий 3 мин", "payload": {"duration": 180}}
        self.assertEqual((await self.w.call("anna", "POST", base, json=call)).status_code, 201)
        self.assertEqual((await self.w.call("anna", "POST", base, json=call)).status_code, 409)
        bad = await self.w.call("anna", "POST", base, json={"kind": "system", "body": "подделка"})
        self.assertEqual(bad.status_code, 422)
        tl = (await self.w.call("anna", "GET", base + "?limit=2")).json()
        self.assertEqual(len(tl), 2)
        kinds = (await self.w.call("anna", "GET", base + "?kind=call")).json()
        self.assertEqual([e["kind"] for e in kinds], ["call"])

    async def test_equipment_crud(self):
        c = await self.make()
        base = f"/clients/{c['id']}/equipment"
        e = await self.w.call("anna", "POST", base, json={"name": "Касса Эвотор 7.3", "serial_number": "SN123"})
        self.assertEqual(e.status_code, 201, e.text)
        eid = e.json()["id"]
        p = await self.w.call("anna", "PATCH", f"{base}/{eid}", json={"status": "repair"})
        self.assertEqual(p.json()["status"], "repair")
        self.assertEqual((await self.w.call("anna", "PATCH", f"{base}/{eid}", json={"status": "bogus"})).status_code, 422)
        self.assertEqual(len((await self.w.call("anna", "GET", base)).json()), 1)
        self.assertEqual((await self.w.call("anna", "DELETE", f"{base}/{eid}")).status_code, 204)
        self.assertEqual((await self.w.call("anna", "GET", base)).json(), [])

    async def test_equipment_links_to_branch(self):
        c = await self.make()
        br = await self.w.call(
            "anna", "POST", f"/clients/{c['id']}/branches", json={"name": "Точка на Светланской", "address": "ул. Светланская 1"},
        )
        self.assertEqual(br.status_code, 201, br.text)
        bid = br.json()["id"]
        eq = await self.w.call(
            "anna",
            "POST",
            f"/clients/{c['id']}/equipment",
            json={"name": "Касса", "serial_number": "A1", "branch_id": bid},
        )
        self.assertEqual(eq.status_code, 201, eq.text)
        self.assertEqual(eq.json()["branch_id"], bid)
        listed = (await self.w.call("anna", "GET", f"/clients/{c['id']}/equipment")).json()
        self.assertEqual(listed[0]["branch_name"], "Точка на Светланской")
        self.assertEqual((await self.w.call("anna", "DELETE", f"/clients/{c['id']}/branches/{bid}")).status_code, 204)
        cleared = (await self.w.call("anna", "GET", f"/clients/{c['id']}/equipment")).json()[0]
        self.assertIsNone(cleared["branch_id"])

    async def test_saved_views_are_personal(self):
        r = await self.w.call("anna", "POST", "/clients/views", json={"name": "Мои лиды", "filters": {"status": "lead"}})
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual(len((await self.w.call("anna", "GET", "/clients/views")).json()), 1)
        self.assertEqual((await self.w.call("boris", "GET", "/clients/views")).json(), [])
        self.assertEqual((await self.w.call("boris", "DELETE", f"/clients/views/{r.json()['id']}")).status_code, 404)
        self.assertEqual((await self.w.call("anna", "DELETE", f"/clients/views/{r.json()['id']}")).status_code, 204)


class CustomFieldsTests(ClientsCase):
    async def define(self, user="lena", **kw):
        body = {"key": "segment", "label": "Сегмент", "type": "select", "options": ["SMB", "Enterprise"], "section": "Коммерция", **kw}
        return await self.w.call(user, "POST", "/clients/fields", json=body)

    async def test_only_manage_defines_fields(self):
        self.assertEqual((await self.define("anna")).status_code, 403)
        r = await self.define("lena")
        self.assertEqual(r.status_code, 201, r.text)
        self.assertEqual((await self.define("lena")).status_code, 409)
        listed = await self.w.call("anna", "GET", "/clients/fields")
        self.assertEqual([f["key"] for f in listed.json()], ["segment"])

    async def test_values_validated_against_definitions(self):
        await self.define()
        await self.define(key="employees", label="Сотрудников", type="number", options=[])
        await self.define(key="vip", label="VIP", type="bool", options=[])
        await self.define(key="since", label="Клиент с", type="date", options=[])
        ok = await self.make(custom={"segment": "SMB", "employees": 12, "vip": True, "since": "2024-05-01"})
        self.assertEqual(ok["custom"]["employees"], 12)
        for bad in (
            {"segment": "Other"},
            {"employees": "много"},
            {"vip": "yes"},
            {"since": "вчера"},
            {"unknown": 1},
        ):
            r = await self.w.call("anna", "POST", "/clients", json={"name": "X", "custom": bad})
            self.assertEqual(r.status_code, 422, bad)
        r = await self.w.call("anna", "PATCH", f"/clients/{ok['id']}", json={"custom": {"employees": 20}})
        self.assertEqual(r.json()["custom"]["employees"], 20)
        self.assertEqual(r.json()["custom"]["segment"], "SMB")  # merge, not replace

    async def test_filter_by_custom_field_and_archive(self):
        await self.define()
        await self.make(name="Малый", custom={"segment": "SMB"})
        await self.make(name="Большой", custom={"segment": "Enterprise"})
        r = await self.w.call("anna", "GET", "/clients?cf.segment=Enterprise")
        self.assertEqual([i["name"] for i in r.json()["items"]], ["Большой"])
        r = await self.w.call("anna", "GET", "/clients?cf.nope=1")
        self.assertEqual(r.status_code, 422)
        fid = (await self.w.call("lena", "GET", "/clients/fields")).json()[0]["id"]
        self.assertEqual((await self.w.call("lena", "DELETE", f"/clients/fields/{fid}")).status_code, 204)
        self.assertEqual((await self.w.call("anna", "GET", "/clients/fields")).json(), [])
        detail = (await self.w.call("anna", "GET", f"/clients?q=Малый")).json()["items"][0]
        self.assertNotIn("segment", detail["custom"])  # archived values are hidden

    async def test_fields_are_per_organization(self):
        await self.define()
        self.assertEqual((await self.w.call("zoe", "GET", "/clients/fields")).json(), [])


class VisibilityTests(ClientsCase):
    async def set_mode(self, mode, user="lena"):
        return await self.w.call(user, "PUT", "/clients/settings", json={"visibility_mode": mode})

    async def test_default_everyone_sees_everyone(self):
        c = await self.make("anna")
        s = (await self.w.call("boris", "GET", "/clients/settings")).json()
        self.assertEqual(s["visibility_mode"], "all")
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{c['id']}")).status_code, 200)
        self.assertEqual((await self.w.call("boris", "GET", "/clients")).json()["total"], 1)

    async def test_only_manage_changes_settings(self):
        self.assertEqual((await self.set_mode("own_and_granted", "anna")).status_code, 403)
        self.assertEqual((await self.set_mode("bogus")).status_code, 422)
        self.assertEqual((await self.set_mode("own_and_granted")).status_code, 200)

    async def test_own_and_granted_mode_flows_through_every_endpoint(self):
        c = await self.make("anna")
        cid = c["id"]
        await self.set_mode("own_and_granted")
        # stranger: list, card and all children are closed
        self.assertEqual((await self.w.call("boris", "GET", "/clients")).json()["total"], 0)
        for url in (f"/clients/{cid}", f"/clients/{cid}/contacts", f"/clients/{cid}/deals",
                    f"/clients/{cid}/interactions", f"/clients/{cid}/equipment", f"/clients/{cid}/access"):
            self.assertEqual((await self.w.call("boris", "GET", url)).status_code, 404, url)
        self.assertEqual((await self.w.call("boris", "POST", f"/clients/{cid}/deals", json={"title": "x"})).status_code, 404)
        # owner and manager-level see it
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{cid}")).status_code, 200)
        self.assertEqual((await self.w.call("lena", "GET", "/clients")).json()["total"], 1)
        # owner grants read to boris
        boris = self.w.users["boris"].id
        g = await self.w.call("anna", "POST", f"/clients/{cid}/access", json={"user_id": boris, "level": "read"})
        self.assertEqual(g.status_code, 201, g.text)
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{cid}")).status_code, 200)
        self.assertEqual((await self.w.call("boris", "GET", "/clients")).json()["total"], 1)
        # read grant does not allow edits
        self.assertEqual((await self.w.call("boris", "PATCH", f"/clients/{cid}", json={"name": "Z"})).status_code, 403)
        # upgrade to write
        await self.w.call("anna", "POST", f"/clients/{cid}/access", json={"user_id": boris, "level": "write"})
        self.assertEqual((await self.w.call("boris", "PATCH", f"/clients/{cid}", json={"name": "Z"})).status_code, 200)
        # grantee cannot re-share
        eugene = self.w.users["eugene"].id
        self.assertEqual((await self.w.call("boris", "POST", f"/clients/{cid}/access", json={"user_id": eugene})).status_code, 403)
        # revoke: the owner cannot, a manager (lena) can
        self.assertEqual((await self.w.call("anna", "DELETE", f"/clients/{cid}/access/{boris}")).status_code, 403)
        self.assertEqual((await self.w.call("lena", "DELETE", f"/clients/{cid}/access/{boris}")).status_code, 204)
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{cid}")).status_code, 404)
        # switching back is instant, no data change needed
        await self.set_mode("all")
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{cid}")).status_code, 200)

    async def test_grant_target_must_be_in_same_org(self):
        c = await self.make("anna")
        zoe = self.w.users["zoe"].id
        r = await self.w.call("anna", "POST", f"/clients/{c['id']}/access", json={"user_id": zoe})
        self.assertEqual(r.status_code, 422)

    async def test_create_in_restricted_mode_stays_visible_to_creator(self):
        await self.set_mode("own_and_granted")
        c = await self.make("boris")
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{c['id']}")).status_code, 200)
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{c['id']}")).status_code, 404)


class EngineerViewTests(ClientsCase):
    async def asyncSetUp(self) -> None:
        await super().asyncSetUp()
        await self.w.add_user("pavel", workspace="engineer", modules=["board"], role="viewer")

    def url(self, cid, task="t1"):
        return f"/clients/{cid}/engineer-view?task_id={task}"

    async def test_whitelist_only(self):
        await self.w.call("lena", "POST", "/clients/fields", json={"key": "gate", "label": "Код домофона", "type": "text", "engineer_visible": True})
        await self.w.call("lena", "POST", "/clients/fields", json={"key": "margin", "label": "Маржа", "type": "number"})
        c = await self.make("anna", custom={"gate": "1234", "margin": 30})
        cid = c["id"]
        await self.w.call("anna", "POST", f"/clients/{cid}/contacts", json={
            "name": "Сергей", "position": "Директор",
            "channels": [{"kind": "phone", "value": "+79991112233", "external_id": "secret-ext"}, {"kind": "email", "value": "s@x.ru"}],
        })
        await self.w.call("anna", "POST", f"/clients/{cid}/deals", json={"title": "Секретная сделка", "amount": 99999})
        await self.w.call("anna", "POST", f"/clients/{cid}/equipment", json={"name": "Касса", "serial_number": "SN1"})
        await self.w.call("anna", "POST", f"/clients/{cid}/interactions", json={"kind": "note", "body": "внутреннее"})
        self.w.link_card("t1", cid, assignees=("eugene",))

        r = await self.w.call("eugene", "GET", self.url(cid))
        self.assertEqual(r.status_code, 200, r.text)
        v = r.json()
        self.assertEqual(set(v), {"id", "name", "inn", "status", "contacts", "equipment", "custom"})
        self.assertEqual(v["custom"], [{"key": "gate", "label": "Код домофона", "type": "text", "value": "1234"}])
        self.assertEqual(v["contacts"], [{"name": "Сергей", "position": "Директор", "phones": ["+79991112233"]}])
        self.assertEqual(v["equipment"][0]["serial_number"], "SN1")
        for leak in ("Секретная", "99999", "внутреннее", "owner", "secret-ext", "margin", "s@x.ru"):
            self.assertNotIn(leak, r.text)

    async def test_engineer_cannot_use_regular_endpoints(self):
        c = await self.make("anna")
        self.w.link_card("t1", c["id"], assignees=("eugene",))
        for url in ("/clients", f"/clients/{c['id']}", f"/clients/{c['id']}/contacts", f"/clients/{c['id']}/deals",
                    f"/clients/{c['id']}/interactions", f"/clients/{c['id']}/equipment",
                    f"/clients/{c['id']}/access", f"/clients/{c['id']}/link-check", "/clients/fields",
                    "/clients/settings", "/clients/views"):
            r = await self.w.call("eugene", "GET", url)
            self.assertEqual(r.status_code, 403, url)
        r = await self.w.call("eugene", "POST", "/clients", json={"name": "X"})
        self.assertEqual(r.status_code, 403)

    async def test_task_id_is_required(self):
        c = await self.make("anna")
        r = await self.w.call("eugene", "GET", f"/clients/{c['id']}/engineer-view")
        self.assertEqual(r.status_code, 422)

    async def test_engineer_without_a_task_gets_nothing(self):
        c = await self.make("anna")
        r = await self.w.call("eugene", "GET", self.url(c["id"], "no-such-task"))
        self.assertEqual(r.status_code, 404)

    async def test_task_of_another_client_does_not_open_this_one(self):
        a = await self.make("anna", name="Альфа")
        b = await self.make("anna", name="Бета", inn="7728168971")
        self.w.link_card("t1", a["id"], assignees=("eugene",))
        self.assertEqual((await self.w.call("eugene", "GET", self.url(a["id"]))).status_code, 200)
        self.assertEqual((await self.w.call("eugene", "GET", self.url(b["id"]))).status_code, 404)

    async def test_task_not_assigned_to_the_engineer(self):
        c = await self.make("anna")
        self.w.link_card("t1", c["id"], assignees=("pavel",))
        self.assertEqual((await self.w.call("eugene", "GET", self.url(c["id"]))).status_code, 404)
        self.assertEqual((await self.w.call("pavel", "GET", self.url(c["id"]))).status_code, 200)

    async def test_task_from_another_organization(self):
        c = await self.make("anna")
        await self.w.add_user("outsider", org="other", workspace=None, modules=["board"], role="viewer")
        self.w.link_card("t1", c["id"], org="other", assignees=("outsider",))
        self.assertEqual((await self.w.call("outsider", "GET", self.url(c["id"]))).status_code, 404)
        # a wcb card is invisible to the other org's engineer, even if they know its id
        self.w.link_card("t2", c["id"], org="wcb", assignees=("outsider",))
        self.assertEqual((await self.w.call("outsider", "GET", self.url(c["id"], "t2"))).status_code, 404)

    async def test_id_enumeration_gives_one_indistinguishable_answer(self):
        c = await self.make("anna")
        other = await self.make("anna", name="Другой", inn="7728168971")
        self.w.link_card("t1", other["id"], assignees=("eugene",))
        answers = set()
        for cid in (c["id"], "00000000-0000-0000-0000-000000000000", "1", other["id"] + "x"):
            r = await self.w.call("eugene", "GET", self.url(cid))
            answers.add((r.status_code, r.text))
        self.assertEqual(len(answers), 1)
        self.assertEqual(next(iter(answers))[0], 404)

    async def test_tasks_down_fails_closed(self):
        c = await self.make("anna")
        self.w.link_card("t1", c["id"], assignees=("eugene",))
        self.w.tasks_down = True
        r = await self.w.call("eugene", "GET", self.url(c["id"]))
        self.assertEqual(r.status_code, 503)
        self.assertNotIn("name", r.json())

    async def test_deleted_client_is_gone_for_engineers(self):
        c = await self.make("anna")
        self.w.link_card("t1", c["id"], assignees=("eugene",))
        await self.w.call("lena", "DELETE", f"/clients/{c['id']}")
        self.assertEqual((await self.w.call("eugene", "GET", self.url(c["id"]))).status_code, 404)

    async def test_works_even_in_restricted_mode_but_only_through_the_task(self):
        c = await self.make("anna")
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})
        self.w.link_card("t1", c["id"], assignees=("eugene",))
        self.assertEqual((await self.w.call("eugene", "GET", self.url(c["id"]))).status_code, 200)
        self.assertEqual((await self.w.call("eugene", "GET", self.url(c["id"], "t9"))).status_code, 404)

    async def test_audit_records_views_and_denials(self):
        c = await self.make("anna")
        self.w.link_card("t1", c["id"], assignees=("eugene",))
        await self.w.call("eugene", "GET", self.url(c["id"]))
        await self.w.call("eugene", "GET", self.url(c["id"], "t404"))
        ok = await self.w.audit("clients.engineer_view")
        bad = await self.w.audit("clients.engineer_view_denied")
        self.assertEqual([(e.entity_id, e.actor_id, e.meta["task_id"]) for e in ok],
                         [(c["id"], self.w.users["eugene"].id, "t1")])
        self.assertEqual([e.meta["task_id"] for e in bad], ["t404"])


class SecurityTests(ClientsCase):
    """Attempts to reach clients that a manager must not see."""

    async def asyncSetUp(self) -> None:
        await super().asyncSetUp()
        self.secret = await self.make("anna", name="Секретный клиент", inn="7728168971")
        await self.w.call("anna", "POST", f"/clients/{self.secret['id']}/contacts", json={
            "name": "Тайный Контакт", "channels": [{"kind": "phone", "value": "+7 (999) 777-66-55"}]})
        await self.w.call("anna", "POST", f"/clients/{self.secret['id']}/deals", json={"title": "Тайная сделка", "amount": 777})
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})

    async def test_search_counts_and_filters_do_not_reveal_hidden_clients(self):
        for qs in ("q=Секретный", "q=7728168971", "q=Тайный", "q=9997776655",
                   f"owner_id={self.w.users['anna'].id}", "status=active", "sort=name", "limit=200"):
            r = await self.w.call("boris", "GET", f"/clients?{qs}")
            self.assertEqual(r.status_code, 200, qs)
            self.assertEqual(r.json()["total"], 0, qs)
            self.assertEqual(r.json()["items"], [], qs)
            self.assertNotIn("Секретный", r.text)

    async def test_every_nested_resource_answers_404(self):
        cid = self.secret["id"]
        gets = ("", "/contacts", "/deals", "/interactions", "/equipment", "/access", "/link-check")
        for suffix in gets:
            self.assertEqual((await self.w.call("boris", "GET", f"/clients/{cid}{suffix}")).status_code, 404, suffix)
        writes = [
            ("PATCH", "", {"name": "x"}), ("DELETE", "", None),
            ("POST", "/contacts", {"name": "x"}), ("POST", "/deals", {"title": "x"}),
            ("POST", "/interactions", {"body": "x"}), ("POST", "/equipment", {"name": "x"}),
            ("POST", "/access", {"user_id": self.w.users["boris"].id}),
            ("DELETE", f"/access/{self.w.users['boris'].id}", None),
        ]
        for method, suffix, body in writes:
            r = await self.w.call("boris", method, f"/clients/{cid}{suffix}", json=body) if body is not None \
                else await self.w.call("boris", method, f"/clients/{cid}{suffix}")
            self.assertEqual(r.status_code, 404, f"{method} {suffix}")
        # nothing changed
        again = (await self.w.call("anna", "GET", f"/clients/{cid}")).json()
        self.assertEqual(again["name"], "Секретный клиент")

    async def test_enumeration_hidden_and_missing_look_the_same(self):
        hidden = await self.w.call("boris", "GET", f"/clients/{self.secret['id']}")
        missing = await self.w.call("boris", "GET", "/clients/00000000-0000-0000-0000-000000000000")
        self.assertEqual((hidden.status_code, hidden.text), (missing.status_code, missing.text))

    async def test_hidden_client_cannot_be_used_as_parent(self):
        hidden = await self.w.call("boris", "POST", "/clients", json={"name": "Д", "parent_client_id": self.secret["id"]})
        missing = await self.w.call("boris", "POST", "/clients", json={"name": "Д", "parent_client_id": "00000000-0000-0000-0000-000000000000"})
        self.assertEqual((hidden.status_code, hidden.text), (missing.status_code, missing.text))
        self.assertEqual(hidden.status_code, 422)

    async def test_manager_other_org_and_engineer_cannot_even_probe(self):
        cid = self.secret["id"]
        self.assertEqual((await self.w.call("zoe", "GET", f"/clients/{cid}")).status_code, 404)
        self.assertEqual((await self.w.call("zoe", "GET", "/clients")).json()["total"], 0)
        self.assertEqual((await self.w.call("eugene", "GET", f"/clients/{cid}")).status_code, 403)

    async def test_denied_attempts_are_audited_and_leave_no_view_entry(self):
        cid = self.secret["id"]
        await self.w.call("boris", "GET", f"/clients/{cid}")
        denied = await self.w.audit("clients.access_denied")
        self.assertEqual([(e.entity_id, e.actor_id) for e in denied], [(cid, self.w.users["boris"].id)])
        views = [e for e in await self.w.audit("clients.view") if e.actor_id == self.w.users["boris"].id]
        self.assertEqual(views, [])

    async def test_view_grant_and_revoke_are_audited(self):
        cid = self.secret["id"]
        boris = self.w.users["boris"].id
        await self.w.call("anna", "GET", f"/clients/{cid}")
        await self.w.call("anna", "POST", f"/clients/{cid}/access", json={"user_id": boris, "level": "read"})
        await self.w.call("lena", "DELETE", f"/clients/{cid}/access/{boris}")
        self.assertEqual(len(await self.w.audit("clients.view")), 1)
        grant = (await self.w.audit("clients.grant"))[0]
        self.assertEqual((grant.entity_id, grant.actor_id, grant.meta["user_id"], grant.meta["level"]),
                         (cid, self.w.users["anna"].id, boris, "read"))
        revoke = (await self.w.audit("clients.revoke"))[0]
        self.assertEqual((revoke.entity_id, revoke.actor_id, revoke.meta["user_id"]),
                         (cid, self.w.users["lena"].id, boris))

    async def test_link_check_for_tasks(self):
        cid = self.secret["id"]
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{cid}/link-check")).json()["ok"], True)
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{cid}/link-check")).status_code, 404)


class CreatorAccessTests(ClientsCase):
    async def test_creator_gets_explicit_grant_independent_of_owner(self):
        boris = self.w.users["boris"].id
        c = await self.make("anna", owner_id=boris)
        self.assertEqual(c["owner_id"], boris)
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})
        r = await self.w.call("anna", "GET", f"/clients/{c['id']}")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["can_edit"])
        grants = (await self.w.call("lena", "GET", f"/clients/{c['id']}/access")).json()
        self.assertEqual([(g["user_id"], g["level"]) for g in grants], [(self.w.users["anna"].id, "write")])

    async def test_creator_cannot_revoke_own_access_only_manager_can(self):
        boris = self.w.users["boris"].id
        c = await self.make("anna", owner_id=boris)
        anna = self.w.users["anna"].id
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})
        for who in ("anna", "boris"):
            r = await self.w.call(who, "DELETE", f"/clients/{c['id']}/access/{anna}")
            self.assertEqual(r.status_code, 403, who)
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{c['id']}")).status_code, 200)
        self.assertEqual((await self.w.call("lena", "DELETE", f"/clients/{c['id']}/access/{anna}")).status_code, 204)
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{c['id']}")).status_code, 404)

    async def test_owner_change_does_not_remove_creator_access(self):
        c = await self.make("anna")
        boris = self.w.users["boris"].id
        await self.w.call("anna", "PATCH", f"/clients/{c['id']}", json={"owner_id": boris})
        await self.w.call("lena", "PUT", "/clients/settings", json={"visibility_mode": "own_and_granted"})
        self.assertEqual((await self.w.call("anna", "GET", f"/clients/{c['id']}")).status_code, 200)
        self.assertEqual((await self.w.call("boris", "GET", f"/clients/{c['id']}")).status_code, 200)


class PureLogicTests(unittest.TestCase):
    def test_access_allows_matrix(self):
        from app.services.clients.access import ClientAccess

        owner = "u1"

        def acc(level, mode, uid="u2"):
            return ClientAccess(org_id="o", user_id=uid, level=level, mode=mode)

        # mode all: read level sees, write level edits
        self.assertTrue(acc("read", "all").allows(owner_id=owner, grant=None, need="read"))
        self.assertFalse(acc("read", "all").allows(owner_id=owner, grant=None, need="write"))
        self.assertTrue(acc("write", "all").allows(owner_id=owner, grant=None, need="write"))
        # restricted mode
        r = acc("write", "own_and_granted")
        self.assertFalse(r.allows(owner_id=owner, grant=None, need="read"))
        self.assertTrue(r.allows(owner_id=owner, grant="read", need="read"))
        self.assertFalse(r.allows(owner_id=owner, grant="read", need="write"))
        self.assertTrue(r.allows(owner_id=owner, grant="write", need="write"))
        self.assertTrue(acc("write", "own_and_granted", uid=owner).allows(owner_id=owner, grant=None, need="write"))
        self.assertTrue(acc("manage", "own_and_granted").allows(owner_id=owner, grant=None, need="write"))
        # a read-level role never gets write from a write grant
        self.assertFalse(acc("read", "own_and_granted").allows(owner_id=owner, grant="write", need="write"))

    def test_custom_values_validation(self):
        from app.services.clients.fields import FieldError, validate_custom_values

        class D:
            def __init__(self, key, type, options=()):
                self.key, self.type, self.options = key, type, list(options)

        defs = {"n": D("n", "number"), "s": D("s", "select", ["a"])}
        self.assertEqual(validate_custom_values({"n": 1, "s": "a"}, defs), {"n": 1, "s": "a"})
        with self.assertRaises(FieldError):
            validate_custom_values({"n": True}, defs)  # bool is not a number
        with self.assertRaises(FieldError):
            validate_custom_values({"zzz": 1}, defs)
        self.assertEqual(validate_custom_values({"n": None}, defs), {"n": None})  # None clears


if __name__ == "__main__":
    unittest.main()


class TasksLookupTests(ClientsCase):
    """The real Office -> Tasks call must carry the signed workspace context.

    Without it Tasks falls back to the default department board and a card of
    another department answers 404 even for the assigned engineer.
    """

    async def test_lookup_sends_bearer_and_signed_workspace_context(self):
        import httpx
        from jose import jwt
        from app.config import settings
        from app.routers import clients as clients_router

        seen: dict = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen["headers"] = dict(request.headers)
            seen["url"] = str(request.url)
            return httpx.Response(200, json={"client_id": "c1", "is_assignee": True})

        real = httpx.AsyncClient
        clients_router.httpx.AsyncClient = lambda **kw: real(transport=httpx.MockTransport(handler), **kw)
        try:
            class Req:
                headers = {"authorization": "Bearer user-token"}
                cookies: dict = {}

            async with self.w.sessions() as db:
                user = await db.get(type(self.w.users["eugene"]), self.w.users["eugene"].id)
                link = await clients_router._tasks_lookup(Req(), user, "task-1", db)
        finally:
            clients_router.httpx.AsyncClient = real
        self.assertEqual(link, {"client_id": "c1", "is_assignee": True})
        self.assertTrue(seen["url"].endswith("/api/cards/task-1/client-link"))
        self.assertEqual(seen["headers"]["authorization"], "Bearer user-token")
        ctx = jwt.decode(seen["headers"]["x-workspace-context"], settings.office_jwt_secret,
                         algorithms=["HS256"], audience="tasks-workspace")
        self.assertEqual(ctx["sub"], self.w.users["eugene"].id)
        self.assertEqual(ctx["role"], "engineer")
