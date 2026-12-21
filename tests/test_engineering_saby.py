"""Unit tests for Saby → engineering job helpers."""

from types import SimpleNamespace

from app.services.engineering_saby import (
    apply_client_profile,
    infer_kind_from_item,
    new_realization_ids,
    parse_sum,
    realization_title,
    scrub_saby_job_title,
    synthetic_card_id,
)


def test_posted_realization_does_not_create_job():
    import asyncio

    from app.services.engineering_saby import ensure_job_from_realization, spawn_jobs_from_history_diff

    created = asyncio.run(
        spawn_jobs_from_history_diff(
            None,
            desk_org_id="worldcashbox",
            inn="253605220117",
            prev=None,
            merged={"items": [{"kind": "realization", "saby_id": "real-1", "state": "Проведен"}]},
        )
    )
    assert created == 0
    assert asyncio.run(
        ensure_job_from_realization(
            None,
            org_slug="worldcashbox",
            inn="253605220117",
            item={"kind": "realization", "saby_id": "real-1"},
        )
    ) is None


def test_parse_sum_variants():
    assert parse_sum(None) == 0.0
    assert parse_sum("") == 0.0
    assert parse_sum("1500") == 1500.0
    assert parse_sum("1 500,50") == 1500.5
    assert parse_sum("1\xa0500.00") == 1500.0
    assert parse_sum("abc") == 0.0


def test_synthetic_card_id_stable_and_short():
    sid = "a" * 80
    card = synthetic_card_id(sid)
    assert card.startswith("saby-")
    assert len(card) <= 64
    assert synthetic_card_id("doc-1") == "saby-doc-1"


def test_new_realization_ids_idempotent():
    prev = {
        "items": [
            {"saby_id": "r1", "kind": "realization", "sum": "100"},
            {"saby_id": "i1", "kind": "invoice", "sum": "200"},
        ]
    }
    merged = {
        "items": [
            {"saby_id": "r1", "kind": "realization", "sum": "100"},
            {"saby_id": "r2", "kind": "realization", "sum": "300", "date": "2026-12-01"},
            {"saby_id": "i2", "kind": "invoice", "sum": "50"},
        ]
    }
    fresh = new_realization_ids(prev, merged)
    assert [row["saby_id"] for row in fresh] == ["r2"]
    assert new_realization_ids(merged, merged) == []


def test_new_realization_ids_first_sync_only_recent():
    from datetime import UTC, datetime, timedelta

    old = (datetime.now(UTC) - timedelta(days=120)).date().isoformat()
    recent = (datetime.now(UTC) - timedelta(days=3)).date().isoformat()
    merged = {
        "items": [
            {"saby_id": "old", "kind": "realization", "date": old, "sum": "1"},
            {"saby_id": "new", "kind": "realization", "date": recent, "sum": "2"},
            {"saby_id": "nodate", "kind": "realization", "sum": "3"},
        ]
    }
    fresh = new_realization_ids(None, merged, first_sync_max_age_days=30)
    assert [row["saby_id"] for row in fresh] == ["new"]


def test_realization_title_prefers_reglament_number():
    title = realization_title({"reglament": "Ремонт ККТ", "number": "42", "title": "длинный"})
    assert "Ремонт ККТ" in title
    assert "№42" in title
    assert "реализац" not in title.lower()


def test_realization_title_hides_realization_label():
    title = realization_title(
        {"reglament": "Реализация", "number": "3594", "title": "Реализация"},
        client_name="ООО Ромашка",
    )
    assert "Реализация" not in title
    assert "ООО Ромашка" in title
    assert "№3594" in title


def test_scrub_saby_job_title():
    assert scrub_saby_job_title("Реализация · 3594 · Реализация") == "3594"
    assert "Реализация" not in scrub_saby_job_title("Реализация · 3594 · Реализация", client_name="Клиент")


def test_infer_kind_from_item():
    assert infer_kind_from_item({"note": "Перерегистрация ККТ"}) == "reregistration"
    assert infer_kind_from_item({"title": "Регистрация кассы"}) == "registration"
    assert infer_kind_from_item({"reglament": "Диагностика"}) == "diagnostics"
    assert infer_kind_from_item({"title": "Реализация", "note": ""}) == "repair"


def test_apply_client_profile_fills_empty_and_fixes_number_title():
    job = SimpleNamespace(
        client_name="",
        address="",
        object_name="",
        client_id=None,
        title="№2840",
        saby_id="x",
        saby_title="№2840",
    )
    changed = apply_client_profile(
        job,
        {
            "client_name": "ИП Тестов",
            "address": "Владивосток",
            "object_name": "",
            "client_id": "",
        },
    )
    assert changed is True
    assert job.client_name == "ИП Тестов"
    assert job.address == "Владивосток"
    assert "ИП Тестов" in job.title
    assert "№2840" in job.title
