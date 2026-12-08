"""Unit tests for Saby → engineering job helpers."""

from app.services.engineering_saby import (
    infer_kind_from_item,
    new_realization_ids,
    parse_sum,
    realization_title,
    scrub_saby_job_title,
    synthetic_card_id,
)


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
            {"saby_id": "r2", "kind": "realization", "sum": "300"},
            {"saby_id": "i2", "kind": "invoice", "sum": "50"},
        ]
    }
    fresh = new_realization_ids(prev, merged)
    assert [row["saby_id"] for row in fresh] == ["r2"]
    assert new_realization_ids(merged, merged) == []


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
