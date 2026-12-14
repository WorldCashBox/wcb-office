from app.desk.services.saby_catalog_sync import (
    SabyPointPickError,
    _is_folder,
    merge_catalog,
    pick_retail_point,
    retail_error_text,
)
from app.desk.services.saby_api import SabyApiError
import pytest


def test_merge_catalog_keeps_manual_and_updates_sbis():
    existing = [
        {"name": "ФН-15", "sku": "FN15", "price": 100, "stock": 1, "sbisId": 10},
        {"name": "Ручная позиция", "sku": "MAN", "price": 50, "stock": 2},
    ]
    incoming = [
        {"name": "ФН-15 нов.", "sku": "FN15", "price": 120, "stock": 5, "sbisId": 10, "unit": "шт"},
        {"name": "Сканер", "sku": "SC1", "price": 3000, "stock": 3, "sbisId": 20, "unit": "шт"},
    ]
    merged, summary = merge_catalog(existing, incoming)
    assert summary["matched"] == 1
    assert summary["new"] == 1
    assert summary["manualKept"] == 1
    assert len(merged) == 3
    fn = next(r for r in merged if r.get("sbisId") == 10)
    assert fn["stock"] == 5
    assert fn["price"] == 120
    assert any(r.get("sku") == "MAN" for r in merged)


def test_is_folder_detects_section_row():
    assert _is_folder({"name": "Кассы", "isParent": True})
    assert _is_folder({"name": "Кассы", "hierarchicalId": 5})
    assert not _is_folder({"name": "Эвотор", "article": "EV1", "cost": 100})
    assert not _is_folder({"name": "ФН без цены", "id": 99, "balance": 0, "cost": None})


def test_pick_retail_point_by_name():
    rows = [
        {"pointId": 1, "name": "Офис Хабаровск"},
        {"pointId": 2, "name": "Склад Владивосток"},
    ]
    assert pick_retail_point(rows, point_id="", point_name="Владивосток") == (2, "Склад Владивосток")


def test_pick_retail_point_requires_choice_when_many():
    rows = [{"pointId": 1, "name": "A"}, {"pointId": 2, "name": "B"}]
    with pytest.raises(SabyPointPickError):
        pick_retail_point(rows, point_id="", point_name="")


def test_retail_error_text_rate_limit():
    raw = '{"error":{"details":"Метод вызывается слишком часто и будет заблокирован на 120 секунд"}}'
    text = retail_error_text(500, raw)
    assert "2 минуты" in text
    assert "jsonrpc" not in text.lower()


def test_pick_retail_point_auto_worldcashbox():
    rows = [
        {"pointId": 1, "name": "WorldCashbox"},
        {"pointId": 2, "name": "Филиал"},
    ]
    assert pick_retail_point(rows, point_id="", point_name="") == (1, "WorldCashbox")