"""Генерация коммерческих документов (КП, договор, счёт) в docx для org."""

from __future__ import annotations

import re
import zipfile
from datetime import date
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

from app.desk.config import get_settings

DOC_KINDS = ("proposal", "contract", "invoice", "price_list")

_KIND_TITLE = {
    "proposal": "Коммерческое предложение",
    "contract": "Договор (черновик)",
    "invoice": "Счёт на оплату (черновик)",
    "price_list": "Прайс / спецификация",
}


def _docs_root() -> Path:
    settings = get_settings()
    raw = (settings.docs_dir or "").strip()
    if raw:
        root = Path(raw)
    else:
        # Каталог загрузок уже принадлежит пользователю приложения. Соседний
        # data/desk-docs на сервере создаёт root, и запись туда даёт 502.
        from app.config import settings as office_settings

        root = Path(office_settings.files_upload_dir) / "desk-docs"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _slug(text: str) -> str:
    raw = re.sub(r"[^\w\-]+", "_", (text or "").strip(), flags=re.U)
    return (raw[:60] or "doc").strip("_") or "doc"


def _paragraphs_to_document_xml(lines: list[str]) -> str:
    body_parts: list[str] = []
    for line in lines:
        text = escape(line) if line else ""
        if not line:
            body_parts.append("<w:p/>")
            continue
        body_parts.append(
            "<w:p><w:r><w:t xml:space=\"preserve\">"
            f"{text}"
            "</w:t></w:r></w:p>"
        )
    body = "".join(body_parts)
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body}<w:sectPr/></w:body></w:document>"
    )


def _write_docx(path: Path, lines: list[str]) -> None:
    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>
"""
    rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
"""
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/document.xml", _paragraphs_to_document_xml(lines))


def build_document_lines(
    *,
    kind: str,
    title: str,
    client_name: str,
    body: str,
    items: list[dict[str, Any]] | None = None,
) -> list[str]:
    kind_title = _KIND_TITLE.get(kind, kind)
    today = date.today().isoformat()
    lines = [
        f"WorldCashbox · {kind_title}",
        f"Дата: {today}",
        f"Сайт: https://worldcashbox.ru/",
        f"Офис: Владивосток, ул. Толстого 32а, оф. 308 · +7 (423) 2-799-759 · vl@worldcashbox.ru",
        "",
        title or kind_title,
        "",
    ]
    if client_name:
        lines.append(f"Клиент / контрагент: {client_name}")
        lines.append("")
    if body:
        lines.extend(body.replace("\r\n", "\n").split("\n"))
        lines.append("")
    if items:
        lines.append("Позиции:")
        for i, item in enumerate(items, 1):
            name = str(item.get("name") or item.get("title") or f"Позиция {i}")
            qty = item.get("qty") or item.get("quantity") or "1"
            price = item.get("price") or item.get("amount") or "по запросу"
            lines.append(f"{i}. {name} — кол-во {qty}, цена {price}")
        lines.append("")
    lines.append(
        "Черновик сформирован сотрудником WorldCashbox. Точные суммы, НДС и реквизиты "
        "уточняются по базе знаний и у офиса перед отправкой клиенту."
    )
    return lines


def create_commercial_document(
    *,
    org_id: str,
    kind: str,
    title: str = "",
    client_name: str = "",
    body: str = "",
    items: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    kind_norm = (kind or "").strip().lower()
    if kind_norm not in DOC_KINDS:
        return {
            "ok": False,
            "error": f"unknown_kind, use one of: {', '.join(DOC_KINDS)}",
        }
    folder = _docs_root() / org_id
    folder.mkdir(parents=True, exist_ok=True)
    fname = f"{date.today().isoformat()}_{kind_norm}_{_slug(title or client_name or kind_norm)}.docx"
    path = folder / fname
    lines = build_document_lines(
        kind=kind_norm,
        title=title or _KIND_TITLE[kind_norm],
        client_name=client_name,
        body=body,
        items=items,
    )
    _write_docx(path, lines)
    return {
        "ok": True,
        "kind": kind_norm,
        "title": title or _KIND_TITLE[kind_norm],
        "path": str(path),
        "filename": fname,
        "note": "Файл сохранён на сервере. Передайте сотруднику или приложите к письму.",
    }
