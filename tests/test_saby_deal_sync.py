"""Проведённая реализация и оплата счёта попадают в сделку с тем же ИНН."""

import sys
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.services.saby_deal_sync import (
    apply_invoice_payment,
    apply_realization_fields,
    lead_watches_saby,
    pick_lead,
    realization_posted,
    same_person,
)


def _lead(inn: str, **fields):
    body = {"inn": inn, "messages": [], "log": []}
    body.update(fields)
    return SimpleNamespace(fields=body, updated_at=datetime(2026, 12, 11, tzinfo=UTC))


class SabyDealSyncTests(unittest.TestCase):
    def test_watch_only_open_invoice_deals(self) -> None:
        self.assertFalse(lead_watches_saby({"inn": "253605220117"}))
        self.assertTrue(
            lead_watches_saby(
                {"inn": "253605220117", "sabyInvoice": {"id": "inv-1", "number": "7", "paid": False}}
            )
        )
        self.assertTrue(
            lead_watches_saby(
                {"inn": "253605220117", "sabyInvoice": {"number": "7", "paid": True}}
            )
        )
        self.assertFalse(
            lead_watches_saby(
                {
                    "inn": "253605220117",
                    "sabyInvoice": {"id": "inv-1", "paid": True},
                    "sabyRealization": {"id": "real-1"},
                }
            )
        )

    def test_draft_is_not_posted(self) -> None:
        self.assertFalse(realization_posted({"kind": "realization", "saby_id": "1", "state": "Черновик"}))
        self.assertFalse(realization_posted({"kind": "realization", "saby_id": "1", "state": ""}))
        self.assertTrue(realization_posted({"kind": "realization", "saby_id": "1", "state": "Выполнение завершено"}))

    def test_realization_lands_once(self) -> None:
        deal = {
            "inn": "253605220117",
            "sabyInvoice": {"id": "inv-1", "number": "7", "date": "01.12.2026"},
            "messages": [],
            "log": [],
        }
        first = apply_realization_fields(
            deal,
            {
                "kind": "realization",
                "saby_id": "real-1",
                "number": "18",
                "date": "11.12.2026",
                "sum": "3000",
                "state": "Проведен",
                "note": "ОФД 15 мес.",
            },
        )
        self.assertIsNotNone(first)
        assert first is not None
        self.assertEqual(first["sabyRealization"]["number"], "18")
        self.assertIn("ОФД", first["sabyRealization"]["note"])
        self.assertEqual(first["messages"][0]["from"], "system")
        again = apply_realization_fields(
            first,
            {"kind": "realization", "saby_id": "real-1", "number": "18", "date": "11.12.2026", "state": "Проведен"},
        )
        self.assertIsNone(again)
        older = apply_realization_fields(
            deal,
            {"kind": "realization", "saby_id": "old", "number": "1", "date": "01.01.2020", "state": "Проведен"},
        )
        self.assertIsNone(older)

    def test_payment_marks_the_invoice_from_this_deal(self) -> None:
        fields = {"sabyInvoice": {"id": "inv-1", "number": "7"}, "messages": [], "log": []}
        patched = apply_invoice_payment(
            fields,
            [{"kind": "invoice", "saby_id": "inv-1", "number": "7", "state": "Оплачен"}],
        )
        self.assertIsNotNone(patched)
        assert patched is not None
        self.assertTrue(patched["sabyInvoice"]["paid"])
        self.assertIsNone(apply_invoice_payment(patched, [{"saby_id": "inv-1", "state": "Оплачен"}]))
        padded = apply_invoice_payment(
            {"sabyInvoice": {"id": "", "number": "0007"}, "messages": [], "log": []},
            [{"kind": "invoice", "saby_id": "other", "number": "7", "state": "Оплата получена"}],
        )
        self.assertIsNotNone(padded)
        assert padded is not None
        self.assertTrue(padded["sabyInvoice"]["paid"])
        unpaid = apply_invoice_payment(
            {"sabyInvoice": {"id": "inv-2", "number": "8"}, "messages": [], "log": []},
            [{"saby_id": "inv-2", "number": "8", "state": "Не оплачен"}],
        )
        self.assertIsNone(unpaid)

    def test_pick_prefers_the_deal_that_issued_the_invoice(self) -> None:
        older = _lead("2543082240")
        older.updated_at = datetime(2026, 12, 1, tzinfo=UTC)
        billed = _lead("2543082240", sabyInvoice={"id": "inv-9", "number": "3"})
        other = _lead("7700000000", sabyInvoice={"id": "x"})
        chosen = pick_lead([older, other, billed], "2543082240", "real-2")
        self.assertIs(chosen, billed)

    def test_owner_name_matches_the_office_user(self) -> None:
        self.assertTrue(same_person("Чеботарь Даниил Дмитриевич", "чеботарь  даниил дмитриевич"))
        self.assertFalse(same_person("Чеботарь Даниил", "Галдина Александра"))


if __name__ == "__main__":
    unittest.main()
