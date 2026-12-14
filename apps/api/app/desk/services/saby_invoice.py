"""Исходящий счёт сделки → СБИС.ЗаписатьДокумент (тип СчетИсх).

Карточка появляется в кабинете: Бизнес → Документы → Счета.
Команду «Отправить» не вызываем: контрагенту по ЭДО счёт сам не уходит.
"""

from __future__ import annotations

import base64
import re
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

# Те же публичные реквизиты, что SELLER в invoice_pdf.py.
SELLER = {
    "name": 'ООО "ВОРЛДКЭШБОКС"',
    "inn": "2543082240",
    "kpp": "253601001",
    "address": "690014, Приморский край, г. Владивосток, ул. Толстого, д. 32А, офис 308",
}

_TZ = ZoneInfo("Asia/Vladivostok")
_MAX_ITEMS = 40


def _digits(raw: str) -> str:
    return "".join(ch for ch in str(raw or "") if ch.isdigit())


class InvoiceInputError(ValueError):
    """Счёт собрать нельзя: нет ИНН, позиций или суммы."""


def _money(value: float) -> str:
    return f"{round(float(value), 2):.2f}"


def _fio(name: str) -> dict[str, str]:
    cleaned = re.sub(r"(?i)\bип\b|[,\"«»]", " ", name or "")
    parts = [part for part in cleaned.split() if part]
    fam = parts[0] if parts else "Покупатель"
    imya = parts[1] if len(parts) > 1 else "—"
    out = {"Фамилия": fam[:60], "Имя": imya[:60]}
    if len(parts) > 2:
        out["Отчество"] = parts[2][:60]
    return out


def party(inn: str, name: str, *, kpp: str = "") -> dict[str, Any]:
    digits = _digits(inn)
    title = (name or "").strip()[:300] or "Контрагент"
    if len(digits) == 12:
        body = {"ИНН": digits, **_fio(title)}
        return {"СвФЛ": body, "ЧастноеЛицо": "Нет"}
    if len(digits) != 10:
        raise InvoiceInputError("ИНН покупателя должен быть из 10 или 12 цифр")
    ul: dict[str, str] = {"ИНН": digits, "Название": title}
    kpp_digits = _digits(kpp)
    if len(kpp_digits) == 9:
        ul["КПП"] = kpp_digits
    return {"СвЮЛ": ul}


def seller_party() -> dict[str, Any]:
    return {
        "СвЮЛ": {
            "ИНН": SELLER["inn"],
            "КПП": SELLER["kpp"],
            "Название": SELLER["name"],
        }
    }


def normalize_items(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        try:
            qty = float(str(item.get("qty") if item.get("qty") is not None else item.get("quantity") or 1).replace(",", "."))
            price = float(str(item.get("price") or 0).replace(" ", "").replace(",", "."))
        except ValueError:
            continue
        if qty <= 0 or price <= 0:
            continue
        unit = str(item.get("unit") or "шт").strip()[:40] or "шт"
        amount = round(qty * price, 2)
        rows.append({"name": name[:300], "unit": unit, "qty": qty, "price": round(price, 2), "sum": amount})
        if len(rows) >= _MAX_ITEMS:
            break
    if not rows:
        raise InvoiceInputError("В счёте нужна хотя бы одна позиция с ценой")
    return rows


def invoice_text(
    *,
    buyer_name: str,
    buyer_inn: str,
    buyer_address: str,
    items: list[dict[str, Any]],
    total: float,
    when: datetime,
) -> str:
    lines = [
        "Счёт на оплату",
        f"Дата: {when.strftime('%d.%m.%Y')}",
        f"Поставщик: {SELLER['name']}, ИНН {SELLER['inn']}, КПП {SELLER['kpp']}",
        SELLER["address"],
        f"Покупатель: {buyer_name}, ИНН {buyer_inn}",
    ]
    if buyer_address.strip():
        lines.append(buyer_address.strip())
    lines.append("")
    for index, row in enumerate(items, 1):
        lines.append(
            f"{index}. {row['name']} — {row['qty']:g} {row['unit']} × {_money(row['price'])} = {_money(row['sum'])}"
        )
    lines.append("")
    lines.append(f"Итого: {_money(total)} руб. Без НДС.")
    lines.append("Счёт сформирован в CRM офиса WorldCashBox.")
    return "\n".join(lines)


def build_invoice_document(
    *,
    buyer_name: str,
    buyer_inn: str,
    buyer_kpp: str = "",
    buyer_address: str = "",
    items: list[dict[str, Any]],
    note: str = "",
    when: datetime | None = None,
) -> dict[str, Any]:
    rows = normalize_items(items)
    moment = when or datetime.now(_TZ)
    total = round(sum(row["sum"] for row in rows), 2)
    inn = _digits(buyer_inn)
    body = invoice_text(
        buyer_name=buyer_name.strip() or "Покупатель",
        buyer_inn=inn,
        buyer_address=buyer_address or "",
        items=rows,
        total=total,
        when=moment,
    )
    comment = (note or "").strip()
    if not comment:
        comment = f"Счёт из CRM · {len(rows)} поз. · {buyer_name.strip()[:40]}"
    return {
        "Тип": "СчетИсх",
        "Дата": moment.strftime("%d.%m.%Y"),
        "Сумма": _money(total),
        "Примечание": comment[:500],
        "НашаОрганизация": seller_party(),
        "Контрагент": party(inn, buyer_name, kpp=buyer_kpp),
        "Вложение": [
            {
                "Название": "Счёт на оплату",
                "Служебный": "Нет",
                "Файл": {
                    "Имя": "schet.txt",
                    "ДвоичныеДанные": base64.b64encode(body.encode("utf-8")).decode("ascii"),
                },
            }
        ],
    }


def invoice_from_result(result: Any, *, fallback_sum: str, fallback_date: str) -> dict[str, str]:
    doc = result
    if isinstance(result, dict) and isinstance(result.get("Документ"), dict):
        doc = result["Документ"]
    if not isinstance(doc, dict):
        doc = {}
    link = str(doc.get("СсылкаДляНашаОрганизация") or doc.get("СсылкаНаАрхив") or "").strip()
    saby_id = str(doc.get("Идентификатор") or "").strip()
    if not saby_id and not link:
        from app.desk.services.saby_api import SabyApiError

        raise SabyApiError("СБИС не вернул карточку счёта", details=result)
    return {
        "saby_id": saby_id,
        "number": str(doc.get("Номер") or "").strip(),
        "date": str(doc.get("Дата") or fallback_date).strip(),
        "sum": str(doc.get("Сумма") or fallback_sum).strip(),
        "link": link,
    }


async def create_outgoing_invoice(
    *,
    buyer_name: str,
    buyer_inn: str,
    buyer_kpp: str = "",
    buyer_address: str = "",
    items: list[dict[str, Any]],
    note: str = "",
) -> dict[str, str]:
    document = build_invoice_document(
        buyer_name=buyer_name,
        buyer_inn=buyer_inn,
        buyer_kpp=buyer_kpp,
        buyer_address=buyer_address,
        items=items,
        note=note,
    )
    from app.desk.services.saby_api import rpc

    result = await rpc("СБИС.ЗаписатьДокумент", {"Документ": document})
    return invoice_from_result(result, fallback_sum=document["Сумма"], fallback_date=document["Дата"])
