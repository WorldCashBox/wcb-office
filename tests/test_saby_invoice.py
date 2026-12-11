"""Счёт сделки собирается в документ СчетИсх без вызова сети."""

import base64
import sys
import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from app.desk.services.saby_invoice import (
    InvoiceInputError,
    build_invoice_document,
    invoice_from_result,
    normalize_items,
)


class SabyInvoiceDocumentTests(unittest.TestCase):
    def test_company_buyer_and_lines(self) -> None:
        when = datetime(2026, 12, 11, 15, 0, tzinfo=ZoneInfo("Asia/Vladivostok"))
        doc = build_invoice_document(
            buyer_name='ООО "Ромашка"',
            buyer_inn="2536052201",
            buyer_kpp="253601001",
            buyer_address="Владивосток",
            items=[{"name": "Касса Атол", "qty": 2, "unit": "шт", "price": 1500.5}],
            when=when,
        )
        self.assertEqual(doc["Тип"], "СчетИсх")
        self.assertEqual(doc["Дата"], "11.12.2026")
        self.assertEqual(doc["Сумма"], "3001.00")
        self.assertEqual(doc["НашаОрганизация"]["СвЮЛ"]["ИНН"], "2543082240")
        self.assertEqual(doc["Контрагент"]["СвЮЛ"]["ИНН"], "2536052201")
        self.assertEqual(doc["Контрагент"]["СвЮЛ"]["КПП"], "253601001")
        self.assertNotIn("Отправить", doc)
        raw = base64.b64decode(doc["Вложение"][0]["Файл"]["ДвоичныеДанные"])
        text = raw.decode("utf-8")
        self.assertIn("Касса Атол", text)
        self.assertIn("3001.00", text)
        self.assertIn("Без НДС", text)

    def test_entrepreneur_uses_person_block(self) -> None:
        doc = build_invoice_document(
            buyer_name="Галдина Александра Николаевна, ИП",
            buyer_inn="253605220117",
            items=[{"name": "Диагностика", "qty": "1", "price": "1000"}],
        )
        person = doc["Контрагент"]["СвФЛ"]
        self.assertEqual(person["ИНН"], "253605220117")
        self.assertEqual(person["Фамилия"], "Галдина")
        self.assertEqual(person["Имя"], "Александра")
        self.assertEqual(doc["Контрагент"]["ЧастноеЛицо"], "Нет")

    def test_rejects_empty_lines(self) -> None:
        with self.assertRaises(InvoiceInputError):
            normalize_items([{"name": "Без цены", "qty": 1, "price": 0}])

    def test_reads_saby_card(self) -> None:
        card = invoice_from_result(
            {"Идентификатор": "abc", "Номер": "15", "Дата": "11.12.2026", "Сумма": "10.00", "СсылкаДляНашаОрганизация": "https://online.saby.ru/doc/abc"},
            fallback_sum="10.00",
            fallback_date="11.12.2026",
        )
        self.assertEqual(card["number"], "15")
        self.assertEqual(card["link"], "https://online.saby.ru/doc/abc")


if __name__ == "__main__":
    unittest.main()
