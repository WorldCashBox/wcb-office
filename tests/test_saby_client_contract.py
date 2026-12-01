from app.desk.services.saby_clients import SABY_COLUMNS, identity_candidates, parse_export_row, reconcile_field


def test_export_contract_has_all_columns_and_preserves_leading_zeroes():
    assert len(SABY_COLUMNS) == 52
    assert len({key for _, key in SABY_COLUMNS}) == 52
    row = {SABY_COLUMNS[4][0]: "0123456789", SABY_COLUMNS[24][0]: "", SABY_COLUMNS[22][0]: "001"}
    parsed = parse_export_row(row)
    assert parsed == {"inn": "0123456789", "kpp": "", "external_id": "001"}


def test_identity_candidates_never_use_names():
    assert identity_candidates({"name": "ООО Ромашка"}) == ()
    assert identity_candidates({"inn": "0123456789", "kpp": "001", "branch_code": "02"}) == (
        ("requisites", "0123456789", "001", "02"),
    )


def test_three_way_merge_preserves_local_conflicts():
    assert reconcile_field("old", "old", "new") == ("incoming", "new")
    assert reconcile_field("old", "local", "old") == ("local", "local")
    assert reconcile_field("old", "local", "new") == ("conflict", "local")
