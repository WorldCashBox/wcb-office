from io import BytesIO

from openpyxl import Workbook

from app.desk.services.saby_clients import (
    SABY_COLUMNS,
    apply_sync,
    build_sync_plan,
    parse_saby_xlsx,
)


def _xlsx(rows):
    workbook = Workbook()
    sheet = workbook.active
    sheet.append([label for label, _ in SABY_COLUMNS])
    for row in rows:
        sheet.append([row.get(label, "") for label, _ in SABY_COLUMNS])
    out = BytesIO()
    workbook.save(out)
    out.seek(0)
    return out


def test_saby_xlsx_parser_keeps_external_identity_and_requisites():
    file = _xlsx(
        [
            {
                "Название (ФИО)": "ООО Ромашка",
                "ИНН": "0123456789",
                "КПП": "001",
                "Код филиала": "02",
                "Внешний ID": "saby-1",
            }
        ]
    )
    rows = parse_saby_xlsx(file)
    assert rows[0]["name"] == "ООО Ромашка"
    assert rows[0]["sabySourceId"] == "saby-1"
    assert rows[0]["sabyIdentity"].startswith("requisites:")


def test_sync_matches_without_replacing_local_fields_and_appends_new():
    existing = [{"name": "ООО Ромашка", "inn": "0123456789", "kpp": "001", "phone": "local", "crmClientId": "c1"}]
    incoming = [
        {"name": "ООО Ромашка", "inn": "0123456789", "kpp": "001", "phone": "saby", "sabySourceId": "saby-1"},
        {"name": "ООО Новый", "inn": "9876543210", "kpp": "002", "sabySourceId": "saby-2"},
    ]
    plan = build_sync_plan(existing, incoming)
    assert plan["matched"] == 1
    assert plan["new"] == 1
    merged, summary, updates = apply_sync(existing, incoming)
    assert summary == {"matched": 1, "new": 1, "total": 2}
    assert merged[0]["phone"] == "local"
    assert merged[1]["crmClientId"]
    assert {source_id for _, source_id, _ in updates} == {"external:saby-1", "external:saby-2"}


def test_sync_refuses_ambiguous_requisites():
    existing = [
        {"name": "A", "inn": "0123456789", "kpp": "001"},
        {"name": "B", "inn": "0123456789", "kpp": "001"},
    ]
    incoming = [{"name": "A", "inn": "0123456789", "kpp": "001"}]
    plan = build_sync_plan(existing, incoming)
    assert plan["ambiguous"] == 1
    assert not plan["safeToApply"]


def test_partial_sync_skips_ambiguous_rows():
    existing = [{"name": "A", "inn": "0123456789", "kpp": "001"}, {"name": "B", "inn": "0123456789", "kpp": "001"}]
    incoming = [{"name": "A", "inn": "0123456789", "kpp": "001"}, {"name": "C"}]
    merged, summary, _ = apply_sync(existing, incoming, allow_partial=True)
    assert len(merged) == 2
    assert summary["new"] == 0
