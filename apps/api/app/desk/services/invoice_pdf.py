"""Бланк счёта на оплату в привычном виде: шапка банка, стороны, таблица, сумма прописью."""

from __future__ import annotations

import re
from datetime import date
from pathlib import Path
from typing import Any

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from app.desk.services.documents import _docs_root

# Реквизиты ООО «Ворлдкэшбокс» для бланка счёта.
SELLER = {
    "name": 'ООО "ВОРЛДКЭШБОКС"',
    "legal": 'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "ВОРЛДКЭШБОКС"',
    "inn": "2543082240",
    "kpp": "253601001",
    "address": "690014, Приморский край, г. Владивосток, ул. Толстого, д. 32А, офис 308",
    "phone": "+7 (423) 2-799-759",
    "director": "Мацкова А. С.",
    "bank": 'Филиал "Центральный" Банка ВТБ (ПАО), г. Москва',
    "bik": "044525411",
    "corr": "30101810145250000411",
    "account": "40702810711020000799",
}

_MONTHS = (
    "",
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
)
_ONES = " ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать".split()
_TENS = " ноль десять двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто".split()
_HUND = " ноль сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот".split()
_FONTS = False


def _font_pairs() -> tuple[tuple[Path, Path], ...]:
    bundled = Path(__file__).resolve().parent.parent / "fonts"
    return (
        (bundled / "DejaVuSans-invoice.ttf", bundled / "DejaVuSans-Bold-invoice.ttf"),
        (bundled / "DejaVuSans.ttf", bundled / "DejaVuSans-Bold.ttf"),
        (Path(r"C:\Windows\Fonts\arial.ttf"), Path(r"C:\Windows\Fonts\arialbd.ttf")),
        (
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
        ),
        (
            Path("/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"),
            Path("/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"),
        ),
    )


def _fonts() -> None:
    global _FONTS
    if _FONTS:
        return
    pair = next((item for item in _font_pairs() if item[0].is_file() and item[1].is_file()), None)
    if pair is None:
        raise RuntimeError("Нет шрифта с кириллицей для PDF")
    regular, _bold = pair
    # Один файл на оба начертания: два шрифта раздувают PDF, и Баобаб
    # отвечает 413 BODY_TOO_LARGE.
    pdfmetrics.registerFont(TTFont("Arial", str(regular)))
    pdfmetrics.registerFont(TTFont("Arial-Bold", str(regular)))
    _FONTS = True


def _plural(n: int, forms: tuple[str, str, str]) -> str:
    n = abs(int(n)) % 100
    if 10 < n < 20:
        return forms[2]
    n %= 10
    if n == 1:
        return forms[0]
    if 2 <= n <= 4:
        return forms[1]
    return forms[2]


def _group(n: int, female: bool) -> list[str]:
    words: list[str] = []
    n %= 1000
    if n >= 100:
        words.append(_HUND[n // 100])
        n %= 100
    if 10 <= n < 20:
        word = _ONES[n]
        if female and n == 1:
            word = "одна"
        elif female and n == 2:
            word = "две"
        words.append(word)
        return words
    if n >= 20:
        words.append(_TENS[n // 10])
        n %= 10
    if n:
        if female and n == 1:
            words.append("одна")
        elif female and n == 2:
            words.append("две")
        else:
            words.append(_ONES[n])
    return words


def rubles_words(amount: int) -> str:
    amount = abs(int(amount))
    parts: list[str] = []
    millions, rest = divmod(amount, 1_000_000)
    thousands, rest = divmod(rest, 1000)
    if millions:
        parts += _group(millions, False)
        parts.append(_plural(millions, ("миллион", "миллиона", "миллионов")))
    if thousands:
        parts += _group(thousands, True)
        parts.append(_plural(thousands, ("тысяча", "тысячи", "тысяч")))
    if rest or not parts:
        parts += _group(rest, False) or ["ноль"]
    parts.append(_plural(rest, ("рубль", "рубля", "рублей")))
    text = " ".join(parts)
    return text[:1].upper() + text[1:] + " 00 копеек"


def _money(value: float) -> str:
    return f"{value:,.2f}".replace(",", " ").replace(".", ",")


def _date_long(day: date) -> str:
    return f"{day.day} {_MONTHS[day.month]} {day.year} г."


def _num(value: Any, default: float = 0) -> float:
    try:
        return float(str(value).replace(" ", "").replace(",", "."))
    except (TypeError, ValueError):
        return default


def _next_number(folder: Path, kind: str) -> int:
    prefix = "schet-" if kind == "invoice" else "kp-"
    best = 0
    for path in folder.glob(f"{prefix}*.pdf"):
        match = re.search(r"-(\d+)\.pdf$", path.name)
        if match:
            best = max(best, int(match.group(1)))
    return best + 1


def _wrap(text: str, font: str, size: float, width: float) -> list[str]:
    words = (text or "").split()
    if not words:
        return [""]
    lines: list[str] = []
    cur = words[0]
    for word in words[1:]:
        trial = cur + " " + word
        if pdfmetrics.stringWidth(trial, font, size) <= width:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    lines.append(cur)
    return lines


def write_document_pdf(
    *,
    org_id: str,
    kind: str,
    buyer_name: str,
    buyer_inn: str,
    buyer_address: str,
    items: list[dict[str, Any]],
) -> dict[str, str]:
    _fonts()
    folder = _docs_root() / org_id
    folder.mkdir(parents=True, exist_ok=True)
    number = _next_number(folder, kind)
    today = date.today()
    prefix = "schet" if kind == "invoice" else "kp"
    title = "Счет на оплату" if kind == "invoice" else "Коммерческое предложение"
    filename = f"{prefix}-{number:04d}.pdf"
    path = folder / filename

    rows = []
    for item in items:
        price = _num(item.get("price"))
        if price <= 0:
            continue
        qty = _num(item.get("qty") or item.get("quantity"), 1) or 1
        rows.append(
            {
                "name": str(item.get("name") or "Позиция").strip(),
                "unit": str(item.get("unit") or "шт"),
                "qty": qty,
                "price": price,
                "sum": round(qty * price, 2),
            }
        )
    total = round(sum(row["sum"] for row in rows), 2)

    c = canvas.Canvas(str(path), pagesize=(595, 842))
    left, right = 36, 559
    width = right - left
    y = 800

    def text(x, y_pos, value, font="Arial", size=9):
        c.setFont(font, size)
        c.drawString(x, y_pos, value)

    def caption(x, y_pos, value):
        c.setFillColorRGB(0.25, 0.25, 0.25)
        text(x, y_pos, value, size=6.5)
        c.setFillColorRGB(0, 0, 0)

    def box(x, y_pos, w, h):
        c.setLineWidth(0.6)
        c.setStrokeColorRGB(0, 0, 0)
        c.rect(x, y_pos, w, h, stroke=1, fill=0)

    if kind == "invoice":
        col_lab, col_val = 52, 158
        col_main = width - col_lab - col_val
        bank = SELLER["bank"] or "—"
        bik = SELLER["bik"] or "—"
        corr = SELLER["corr"] or "—"
        account = SELLER["account"] or "—"
        top = y
        h_bank, h_inn, h_recv = 34, 22, 30
        box(left, top - h_bank, col_main, h_bank)
        box(left + col_main, top - 17, col_lab, 17)
        box(left + col_main + col_lab, top - 17, col_val, 17)
        box(left + col_main, top - h_bank, col_lab, h_bank - 17)
        box(left + col_main + col_lab, top - h_bank, col_val, h_bank - 17)
        bank_lines = _wrap(bank, "Arial", 8, col_main - 8)[:2]
        text(left + 4, top - 12, bank_lines[0], size=8)
        if len(bank_lines) > 1:
            text(left + 4, top - 22, bank_lines[1], size=8)
        caption(left + 4, top - h_bank + 3, "Банк получателя")
        text(left + col_main + 3, top - 12, "БИК", size=8)
        text(left + col_main + col_lab + 3, top - 12, bik, size=8)
        text(left + col_main + 3, top - h_bank + 5, "Сч. №", size=8)
        text(left + col_main + col_lab + 3, top - h_bank + 5, corr, size=8)
        y = top - h_bank
        half = col_main / 2
        box(left, y - h_inn, half, h_inn)
        box(left + half, y - h_inn, col_main - half, h_inn)
        box(left + col_main, y - h_inn, col_lab, h_inn)
        box(left + col_main + col_lab, y - h_inn, col_val, h_inn)
        text(left + 4, y - 14, f"ИНН  {SELLER['inn']}", size=9)
        text(left + half + 4, y - 14, f"КПП  {SELLER['kpp']}", size=9)
        text(left + col_main + 3, y - 14, "Сч. №", size=8)
        text(left + col_main + col_lab + 3, y - 14, account, size=8)
        y -= h_inn
        receiver = SELLER.get("legal") or SELLER["name"]
        recv_lines = _wrap(receiver, "Arial-Bold", 8, col_main - 8)[:2]
        h_recv = 16 + 11 * len(recv_lines)
        box(left, y - h_recv, col_main, h_recv)
        box(left + col_main, y - h_recv, col_lab + col_val, h_recv)
        line_y = y - 12
        for line in recv_lines:
            text(left + 4, line_y, line, font="Arial-Bold", size=8)
            line_y -= 11
        caption(left + 4, y - h_recv + 3, "Получатель")
        y -= h_recv + 10

    head = f"{title} № {number} от {_date_long(today)}"
    text(left, y, head, font="Arial-Bold", size=13)
    y -= 4
    c.setStrokeColorRGB(0, 0, 0)
    c.setLineWidth(1.5)
    c.line(left, y, right, y)
    y -= 16

    supplier = (
        f"{SELLER['name']}, ИНН {SELLER['inn']}, КПП {SELLER['kpp']}, ОГРН 1152543020629, "
        f"{SELLER['address']}, тел. {SELLER['phone']}"
    )
    buyer = buyer_name or "Покупатель"
    if buyer_inn:
        buyer += f", ИНН {buyer_inn}"
    if buyer_address:
        buyer += f", {buyer_address}"
    for label, value in (("Поставщик (Исполнитель):", supplier), ("Покупатель (Заказчик):", buyer)):
        text(left, y, label, font="Arial-Bold", size=8)
        gap = pdfmetrics.stringWidth(label + " ", "Arial-Bold", 8)
        lines = _wrap(value, "Arial", 8, width - gap)
        text(left + gap, y, lines[0], size=8)
        for extra in lines[1:]:
            y -= 11
            text(left, y, extra, size=8)
        y -= 13

    cols = [28, 250, 50, 40, 70, 85]
    headers = ["№", "Товары (работы, услуги)", "Кол-во", "Ед.", "Цена", "Сумма"]
    aligns = ["c", "l", "r", "c", "r", "r"]
    row_h = 16

    def draw_row(values: list[str], yy: float, header: bool = False, height: float = row_h) -> None:
        x = left
        for i, col in enumerate(cols):
            c.setFillColorRGB(0.93, 0.93, 0.93) if header else c.setFillColorRGB(1, 1, 1)
            c.setStrokeColorRGB(0, 0, 0)
            c.rect(x, yy - height, col, height, stroke=1, fill=1)
            c.setFillColorRGB(0, 0, 0)
            font = "Arial-Bold" if header else "Arial"
            c.setFont(font, 8)
            shown = values[i]
            pad = 3
            if aligns[i] == "r":
                c.drawRightString(x + col - pad, yy - height + 4, shown)
            elif aligns[i] == "c":
                c.drawCentredString(x + col / 2, yy - height + 4, shown)
            else:
                c.drawString(x + pad, yy - height + 4, shown)
            x += col

    draw_row(headers, y, header=True)
    y -= row_h
    for index, row in enumerate(rows, 1):
        name_lines = _wrap(row["name"], "Arial", 8, cols[1] - 6)
        height = max(row_h, 11 * len(name_lines) + 6)
        if y - height < 90:
            c.showPage()
            y = 800
            draw_row(headers, y, header=True)
            y -= row_h
        values = [
            str(index),
            name_lines[0],
            _money(row["qty"]).rstrip("0").rstrip(",") if row["qty"] != int(row["qty"]) else str(int(row["qty"])),
            row["unit"],
            _money(row["price"]),
            _money(row["sum"]),
        ]
        draw_row(values, y, height=height)
        extra_y = y - 14
        for extra in name_lines[1:]:
            text(left + cols[0] + 3, extra_y, extra, size=8)
            extra_y -= 11
        y -= height

    y -= 16
    sum_right = left + sum(cols)
    label_x = sum_right - 210

    def total_line(label: str, value: str, bold: bool = False) -> None:
        nonlocal y
        font = "Arial-Bold" if bold else "Arial"
        text(label_x, y, label, font=font, size=9)
        c.setFont(font, 9)
        c.drawRightString(sum_right - 2, y, value)
        y -= 13

    total_line("Итого:", _money(total), True)
    total_line("Без налога (НДС):", "—")
    total_line("Всего к оплате:", _money(total), True)
    y -= 20
    count = len(rows)
    names = _plural(count, ("наименование", "наименования", "наименований"))
    text(left, y, f"Всего {count} {names}, на сумму {_money(total)} руб.", size=9)
    y -= 14
    for line in _wrap(rubles_words(int(round(total))), "Arial-Bold", 10, width):
        text(left, y, line, font="Arial-Bold", size=10)
        y -= 13
    y -= 18
    c.setLineWidth(1.2)
    c.line(left, y, right, y)
    y -= 28
    text(left, y, "Руководитель", size=9)
    c.line(left + 80, y - 1, left + 220, y - 1)
    text(left + 230, y, SELLER["director"], size=9)
    y -= 22
    text(left, y, "Бухгалтер", size=9)
    c.line(left + 80, y - 1, left + 220, y - 1)
    text(left, 28, "WorldCashbox · worldcashbox.ru", size=7)

    c.save()
    return {
        "url": f"/api/v1/desk/crm/files/{filename}",
        "name": f"{title} № {number}.pdf",
        "filename": filename,
        "number": str(number),
        "date": _date_long(today),
        "kind": kind,
    }
