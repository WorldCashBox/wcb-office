from app.desk.routers.crm import bulk_item_matches, locate_bulk_offset


def test_locate_bulk_offset_walks_chunks_and_skips_gaps():
    lengths = [(0, 200), (1, 200), (3, 50)]
    assert locate_bulk_offset(lengths, 0, 4) == (0, 0)
    assert locate_bulk_offset(lengths, 200, 4) == (1, 0)
    assert locate_bulk_offset(lengths, 400, 4) == (3, 0)
    assert locate_bulk_offset(lengths, 449, 4) == (3, 49)
    assert locate_bulk_offset(lengths, 450, 4) is None


def test_locate_bulk_offset_ignores_chunks_past_manifest():
    lengths = [(0, 40), (1, 40), (2, 10)]
    assert locate_bulk_offset(lengths, 40, 1) is None
    assert locate_bulk_offset(lengths, 39, 1) == (0, 39)


def test_bulk_item_matches_inn_before_name():
    stored = {"inn": "7707 083 893", "name": "Ромашка"}
    assert bulk_item_matches(stored, "7707083893", "Другое")
    assert not bulk_item_matches(stored, "7707083894", "Ромашка")
    assert bulk_item_matches({"name": "Ромашка"}, "", "Ромашка")
    assert not bulk_item_matches({"name": "Ромашка"}, "", "Другое")
    assert bulk_item_matches({"name": ""}, "", "")
    assert not bulk_item_matches(["not", "a", "client"], "", "")
