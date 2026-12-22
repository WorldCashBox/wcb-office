from unittest.mock import patch
from uuid import uuid4
from tests.test_clients import ClientsCase
from app.config import settings
from app.models import PlatformSite


class Bots(ClientsCase):
    async def test_history(self):
        token = "x" * 40
        self.enterContext(
            patch.object(settings, "request_ingest_tokens", {"wcb": {"shop": token}})
        )
        await self.w.add_user(
            "boss",
            role="admin",
            workspace="administrator",
            modules=["sites", "requests"],
        )
        async with self.w.sessions.begin() as db:
            for site in ("shop", "second"):
                db.add(PlatformSite(org_id="wcb", site_key=site, origins={}, name=site))
        path = "/chatbots/shop"
        headers = {"Authorization": "Bearer " + token, "X-Request-Org": "wcb"}
        data = dict(
            external_id=str(uuid4()),
            conversationId=str(uuid4()),
            message="Hello",
            answer="Hi",
        )

        async def send(key="shop"):
            return await self.w.client.post(
                "/api/v1/chatbots/ingest/" + key, headers=headers, json=data
            )

        self.assertEqual((await send("second")).status_code, 401)
        self.assertFalse((await send()).json()["created"])
        self.assertEqual((await self.w.call("anna", "GET", path)).status_code, 403)
        profile = dict(name="Bot", welcome="Hi", history_enabled=True, version=0)

        async def save():
            return await self.w.call("boss", "PUT", path, json=profile)

        result = await save()
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual((await save()).status_code, 409)
        self.assertTrue((await send()).json()["created"])
        self.assertFalse((await send()).json()["created"])
        lead = dict(
            external_id=str(uuid4()),
            conversationId=data["conversationId"],
            name="Test",
            city="",
            phone="123",
            formType="request",
            consent=True,
        )
        await self.w.client.post(
            "/api/v1/requests/ingest/shop", headers=headers, json=lead
        )
        profile.update(version=1, history_enabled=False)
        self.assertEqual((await save()).status_code, 200)
        data["external_id"] = str(uuid4())
        self.assertFalse((await send()).json()["created"])
        item = (await self.w.call("boss", "GET", path + "/conversations")).json()[
            "items"
        ][0]
        self.assertEqual(len(item["turns"]), 1)
        self.assertEqual(item["name"], "Test")
        self.assertEqual(
            (await self.w.call("boss", "GET", "/chatbots/second/conversations")).json()[
                "items"
            ],
            [],
        )

    async def test_import(self):
        from app.import_requests import reconcile_bots
        from datetime import UTC, datetime

        site = PlatformSite(org_id="wcb", site_key="shop", origins={}, name="Shop")
        profile = dict(name="Bot", welcome="Hi", version=4, history_enabled=True)
        turn = dict(
            external_id=uuid4(),
            conversation_id=uuid4(),
            message="Hello",
            answer="Hi",
            created_at=datetime.now(UTC),
        )

        async def turns():
            yield turn

        async with self.w.sessions.begin() as db:
            db.add(site)
            await db.flush()

            async def scan(apply=False):
                return await reconcile_bots(
                    db, "wcb", "shop", site.id, profile, turns(), apply
                )

            self.assertEqual((await scan())["missing"], 2)
            await scan(True)
            await db.flush()
            self.assertEqual((await scan())["missing"], 0)
            turn["message"] = "Other"
            with self.assertRaises(ValueError):
                await scan(True)

    async def test_policy_permissions_preview_and_live_decision(self):
        token = "y" * 40
        self.enterContext(
            patch.object(settings, "request_ingest_tokens", {"wcb": {"evobox": token}})
        )
        await self.w.add_user(
            "boss", role="admin", workspace="administrator", modules=["sites"]
        )
        async with self.w.sessions.begin() as db:
            db.add(
                PlatformSite(org_id="wcb", site_key="evobox", origins={}, name="EvoBox")
            )
        path = "/chatbots/evobox/policy"
        self.assertEqual((await self.w.call("anna", "GET", path)).status_code, 403)
        config = (await self.w.call("boss", "GET", path)).json()
        self.assertEqual(config["mode"], "hybrid")
        config["entries"].append(
            dict(id="new", label="Проверка", answer="Ответ из Office")
        )
        question = dict(message="Проверка")
        preview = await self.w.call(
            "boss",
            "POST",
            "/chatbots/evobox/preview",
            json={"policy": config, "question": question},
        )
        self.assertEqual(preview.json()["reply"]["id"], "new")

        async def live(site="evobox"):
            return await self.w.client.post(
                "/api/v1/chatbots/ingest/" + site + "/resolve",
                headers={"Authorization": "Bearer " + token, "X-Request-Org": "wcb"},
                json=question,
            )

        self.assertEqual((await live("worldcashbox")).status_code, 401)
        self.assertEqual((await live()).json()["kind"], "model")
        self.assertEqual(
            (await self.w.call("boss", "PUT", path, json=config)).status_code, 200
        )
        self.assertEqual(
            (await self.w.call("boss", "PUT", path, json=config)).status_code, 409
        )
        self.assertEqual((await live()).json(), preview.json())
        self.assertNotIn("system", preview.json())


def test_site_rules_and_model_context():
    from app.services.bot_engine import default_policy, resolve, Question

    def answer(site, message, **kwargs):
        return resolve(default_policy("wcb", site), Question(message=message, **kwargs))

    for msg, catalog in [
        ("Сколько стоит Эвотор?", "price"),
        ("Что такое КСО Эвотор?", "kso"),
    ]:
        result = answer("evobox", msg, **{catalog: "Цена из каталога"})
        assert result["kind"] == "answer"
        assert result["reply"]["answer"].startswith("Цена из каталога")
    assert answer("evobox", "Добрый день")["kind"] == "model"
    digital = answer("digital", "Сколько стоит внедрение?")
    assert digital["kind"] == "model" and digital["reply"]["id"] == "price"
    assert "Цифробокс" in digital["system"]
    assert answer("worldcashbox", "iiko")["reply"]["id"] == "faq-3"
    for msg, expected in [
        ("70 тысяч", "70 000"),
        ("210 000", "210 000"),
        ("40000", "40 000"),
    ]:
        reply = answer(
            "worldcashbox",
            msg,
            history=[dict(role="assistant", content="Какой бюджет?")],
        )
        assert expected in reply["reply"]["answer"]
        assert reply["kind"] == "answer"
    assert not default_policy("other", "digital").knowledge


def test_recommendations_use_selected_budget_and_custom_products():
    from app.services.bot_engine import Selection, default_policy, recommend

    policy = default_policy("wcb", "worldcashbox")
    selection = Selection(
        businessType="retail",
        size="large",
        needs=["pos", "marking", "accounting"],
        budget="low",
    )
    result = recommend(policy, selection)
    assert result == {
        "ceiling": 50000,
        "ids": [
            "pos-center-wise",
            "pos-center-k210-light",
            "bitrix24",
            "marking-service",
        ],
    }
    policy.products["retail-large"] = ["custom", "bitrix24"]
    selection.budget = "high"
    updated = recommend(policy, selection)
    assert updated["ceiling"] is None
    assert updated["ids"] == [
        "custom",
        "bitrix24",
        "pos-center-k210-light",
        "marking-service",
    ]
