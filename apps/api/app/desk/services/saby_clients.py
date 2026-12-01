"""Saby client export parsing and conservative Desk CRM reconciliation.

The source is an XLSX export from Saby CRM. The module deliberately does not
call Saby or mutate the database; the Desk router owns the transaction.
"""

from __future__ import annotations

from collections import defaultdict
import re
from typing import Any, BinaryIO
from uuid import uuid4

# Column names in the actual WCB CRM export, in their original order. Values
# are kept as strings: identifiers, telephone numbers and leading zeroes matter.
SABY_COLUMNS = (
    ("Название (ФИО)", "name"), ("Фамилия", "last_name"), ("Имя", "first_name"),
    ("Отчество", "middle_name"), ("ИНН", "inn"), ("Адрес", "address"),
    ("Ответственный", "responsible"), ("Подразделение(ответственного)", "responsible_department"),
    ("Электронная почта", "email"), ("Сайт", "website"), ("Telegram", "telegram"),
    ("Max", "max"), ("Viber", "viber"), ("Skype", "skype"), ("WhatsApp", "whatsapp"),
    ("ВКонтакте", "vk"), ("Одноклассники", "odnoklassniki"), ("Facebook", "facebook"),
    ("Twitter", "twitter"), ("LinkedIn", "linkedin"), ("Instagram", "instagram"),
    ("Примечание", "note"), ("Внешний ID", "external_id"), ("Код филиала", "branch_code"),
    ("КПП", "kpp"), ("ОГРН/ОГРНИП", "ogrn"), ("ОКПО", "okpo"),
    ("Основной ОКВЭД (Вид деятельности)", "okved"), ("Фактический адрес", "actual_address"),
    ("Фамилия руководителя", "director_last_name"), ("Имя руководителя", "director_first_name"),
    ("Отчество руководителя", "director_middle_name"), ("Рег. номер ПФ", "pension_number"),
    ("ОКТМО", "oktmo"), ("Телефон", "phone"), ("ФСРАР ID", "fsrar_id"),
    ("Идентификатор ЭДО", "edo_identifier"), ("Мобильный телефон", "mobile_phone"),
    ("Домашний телефон", "home_phone"), ("Рабочий телефон", "work_phone"), ("Факс", "fax"),
    ("Что продают?", "business_activity"), ("Онлайн касса", "cash_register"),
    ("Прогрммное обеспечение", "software"), ("Принтер этикеток, сканер, весы", "equipment"),
    ("ОФД", "ofd"), ("Эквайринг", "acquiring"), ("Договор тех. сопровождения", "support_contract"),
    ("ID ЭДО", "edo_id"), ("ЕГАИС", "egais"), ("Адрес торговой точки", "shop_address"),
    ("РКО СБЕР", "bank_service"),
)


def parse_export_row(row: dict[str, Any]) -> dict[str, str]:
    """Only map columns present in the row; missing and empty are distinct."""
    return {key: str(row[label] if row[label] is not None else "").strip()
            for label, key in SABY_COLUMNS if label in row}


def identity_candidates(client: dict[str, str]) -> tuple[tuple[str, ...], ...]:
    """Return candidates for review, never proof that two cards are identical."""
    result = []
    if client.get("external_id"):
        result.append(("external_id", client["external_id"].strip()))
    inn = client.get("inn", "").strip()
    if inn.isdigit() and len(inn) in (10, 12):
        result.append(("requisites", inn, client.get("kpp", "").strip(), client.get("branch_code", "").strip()))
    return tuple(result)


def reconcile_field(base: str | None, local: str | None, incoming: str | None) -> tuple[str, str | None]:
    """Three-way merge: conflicts require review; never infer time ordering."""
    if local == incoming:
        return "unchanged", local
    if local == base:
        return "incoming", incoming
    if incoming == base:
        return "local", local
    return "conflict", local


SYNC_FIELDS = (
    "name", "last_name", "first_name", "middle_name", "inn", "kpp", "branch_code",
    "address", "actual_address", "phone", "mobile_phone", "home_phone", "work_phone", "fax",
    "email", "website", "telegram", "max", "viber", "skype", "whatsapp", "vk", "odnoklassniki",
    "facebook", "twitter", "linkedin", "instagram", "responsible", "responsible_department",
    "note", "external_id", "ogrn", "okpo", "okved", "director_last_name", "director_first_name",
    "director_middle_name", "pension_number", "oktmo", "fsrar_id", "edo_identifier", "mobile_phone",
    "business_activity", "cash_register", "software", "equipment", "ofd", "acquiring",
    "support_contract", "edo_id", "egais", "shop_address", "bank_service",
)


def _text(value: Any) -> str:
    return str(value or "").strip()


def _norm_key(value: Any) -> str:
    return re.sub(r"[^a-zа-яё0-9]+", "", _text(value).lower())


def _extra_value(row: dict[str, str], *needles: str) -> str:
    wanted = tuple(_norm_key(x) for x in needles)
    for key, value in row.items():
        norm = _norm_key(key)
        if any(needle and needle in norm for needle in wanted) and _text(value):
            return _text(value)
    return ""


def to_crm_client(row: dict[str, str]) -> dict[str, Any]:
    """Convert the 52-column Saby contract to the Desk client shape."""
    parsed = {key: _text(value) for key, value in row.items() if _text(value)}
    name = parsed.get("name") or " ".join(
        x for x in (parsed.get("last_name"), parsed.get("first_name"), parsed.get("middle_name")) if x
    )
    director = " ".join(
        x for x in (parsed.get("director_last_name"), parsed.get("director_first_name"), parsed.get("director_middle_name")) if x
    )
    out: dict[str, Any] = {
        "name": name,
        "inn": parsed.get("inn", ""),
        "kpp": parsed.get("kpp", ""),
        "branch_code": parsed.get("branch_code", ""),
        "phone": ", ".join(dict.fromkeys(x for x in (
            parsed.get("phone", ""), parsed.get("mobile_phone", ""), parsed.get("work_phone", ""), parsed.get("home_phone", "")
        ) if x)),
        "email": parsed.get("email", ""),
        "address": parsed.get("actual_address") or parsed.get("address", ""),
        "responsible": parsed.get("responsible", ""),
        "director": director,
        "directorPos": "Руководитель" if director else "",
        "comment": parsed.get("note", ""),
        "site": parsed.get("website", ""),
        "okved": parsed.get("okved", ""),
        "edoId": parsed.get("edo_identifier") or parsed.get("edo_id", ""),
        "sabyFields": parsed,
    }
    # Keep every source value available for later conflict review.
    for key, value in parsed.items():
        if value and key not in out:
            out[key] = value
    sid = parsed.get("external_id", "")
    req = requisition_identity(out)
    if sid:
        out["sabySourceId"] = sid
    if req:
        out["sabyIdentity"] = req
    return out


def requisition_identity(client: dict[str, Any]) -> str:
    inn = re.sub(r"\D", "", _text(client.get("inn")))
    if len(inn) not in (10, 12):
        return ""
    return "requisites:" + ":".join((inn, _text(client.get("kpp")), _text(client.get("branch_code"))))


def source_identity(client: dict[str, Any]) -> str:
    sid = _text(client.get("sabySourceId") or client.get("external_id") or client.get("source_id"))
    if sid:
        return "external:" + sid
    return requisition_identity(client)


def _identity_keys(client: dict[str, Any]) -> tuple[str, ...]:
    keys = []
    sid = _text(client.get("sabySourceId") or client.get("external_id") or client.get("source_id"))
    if sid:
        keys.append("external:" + sid)
    req = requisition_identity(client)
    if req:
        keys.append(req)
        parts = req.split(":", 2)
        if len(parts) == 3:
            keys.append("requisites-short:" + parts[1] + ":" + _text(client.get("kpp")))
    return tuple(dict.fromkeys(keys))


def parse_saby_xlsx(stream: BinaryIO) -> list[dict[str, Any]]:
    """Read a Saby CRM XLSX export without retaining the workbook."""
    from openpyxl import load_workbook

    workbook = load_workbook(stream, read_only=True, data_only=True)
    try:
        sheet = workbook.active
        rows = list(sheet.iter_rows(values_only=True))
    finally:
        workbook.close()
    if not rows:
        raise ValueError("Файл Saby пуст")
    expected = {_norm_key(label): label for label, _ in SABY_COLUMNS}
    header_row = -1
    header: list[str] = []
    best = 0
    for index, values in enumerate(rows[:20]):
        current = [_text(value) for value in values]
        score = sum(1 for value in current if _norm_key(value) in expected)
        if score > best:
            best, header_row, header = score, index, current
    if header_row < 0 or best < 2:
        raise ValueError("Не найден заголовок выгрузки Saby")
    result: list[dict[str, Any]] = []
    for values in rows[header_row + 1 :]:
        row = {header[index]: _text(values[index]) if index < len(values) else "" for index in range(len(header))}
        parsed = parse_export_row(row)
        if not any(parsed.values()):
            continue
        client = to_crm_client(parsed)
        if client.get("name"):
            result.append(client)
    return result


def build_sync_plan(
    existing: list[dict[str, Any]], incoming: list[dict[str, Any]], *, limit: int | None = 200
) -> dict[str, Any]:
    """Plan a non-destructive merge; names and phones never identify a card."""
    by_key: dict[str, list[int]] = defaultdict(list)
    for index, client in enumerate(existing):
        for key in _identity_keys(client):
            by_key[key].append(index)
    incoming_keys: dict[str, list[int]] = defaultdict(list)
    for index, client in enumerate(incoming):
        for key in _identity_keys(client):
            incoming_keys[key].append(index)

    matched: list[dict[str, Any]] = []
    new: list[dict[str, Any]] = []
    ambiguous: list[dict[str, Any]] = []
    unidentified: list[dict[str, Any]] = []
    seen_existing: set[int] = set()
    for index, client in enumerate(incoming):
        keys = _identity_keys(client)
        if not keys:
            unidentified.append({"incomingIndex": index, "name": _text(client.get("name"))})
            continue
        duplicate = [key for key in keys if len(incoming_keys[key]) > 1]
        candidates = sorted({item for key in keys for item in by_key.get(key, [])})
        if duplicate or len(candidates) > 1 or (candidates and candidates[0] in seen_existing):
            ambiguous.append({"incomingIndex": index, "name": _text(client.get("name")), "keys": keys})
            continue
        if candidates:
            existing_index = candidates[0]
            seen_existing.add(existing_index)
            local = existing[existing_index]
            changed = [key for key in SYNC_FIELDS if _text(client.get(key)) and _text(local.get(key)) != _text(client.get(key))]
            matched.append({"incomingIndex": index, "existingIndex": existing_index, "name": _text(client.get("name")), "keys": keys, "changedFields": changed})
        else:
            new.append({"incomingIndex": index, "name": _text(client.get("name")), "keys": keys})
    return {
        "source": "saby",
        "incoming": len(incoming),
        "existing": len(existing),
        "matched": len(matched),
        "new": len(new),
        "ambiguous": len(ambiguous),
        "unidentified": len(unidentified),
        "matchedRows": matched if limit is None else matched[:limit],
        "newRows": new if limit is None else new[:limit],
        "ambiguousRows": ambiguous if limit is None else ambiguous[:limit],
        "unidentifiedRows": unidentified if limit is None else unidentified[:limit],
        "safeToApply": not ambiguous and not unidentified,
    }


def apply_sync(
    existing: list[dict[str, Any]],
    incoming: list[dict[str, Any]],
    source_snapshots: dict[str, dict[str, Any]] | None = None,
    *,
    allow_partial: bool = False,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[tuple[str, str, dict[str, Any]]]]:
    """Merge only unambiguous rows and return updated rows plus source snapshots."""
    source_snapshots = source_snapshots or {}
    plan = build_sync_plan(existing, incoming)
    if not plan["safeToApply"] and not allow_partial:
        raise ValueError("Выгрузка содержит неоднозначные или несопоставимые строки; сначала разберите их")
    merged = [dict(row) for row in existing]
    source_updates: list[tuple[str, str, dict[str, Any]]] = []
    by_incoming = {item["incomingIndex"]: item for item in plan["matchedRows"]}
    # matchedRows is intentionally bounded for display, so rebuild the full map for applying.
    full_plan = build_sync_plan(existing, incoming, limit=None)
    for item in full_plan["matchedRows"]:
        by_incoming[item["incomingIndex"]] = item
    new_indices = {item["incomingIndex"] for item in full_plan["newRows"]}
    # Recompute without the response cap for actual application.
    for incoming_index, client in enumerate(incoming):
        if incoming_index in by_incoming:
            existing_index = by_incoming[incoming_index]["existingIndex"]
            target = merged[existing_index]
            cid = _text(target.get("crmClientId")) or str(uuid4())
            target["crmClientId"] = cid
            sid = source_identity(client)
            if sid:
                target["sabySourceId"] = _text(client.get("sabySourceId") or client.get("external_id"))
                target["sabyIdentity"] = sid
            base = source_snapshots.get(sid, {})
            conflicts = []
            for key in SYNC_FIELDS:
                incoming_value = _text(client.get(key))
                if not incoming_value:
                    continue
                local_value = _text(target.get(key))
                if base:
                    state, value = reconcile_field(_text(base.get(key)), local_value, incoming_value)
                    if state == "conflict":
                        conflicts.append(key)
                        continue
                    if value is not None:
                        target[key] = value
                elif not local_value or local_value == incoming_value:
                    target[key] = incoming_value
            if conflicts:
                target.setdefault("sabyConflicts", {})[sid or "row"] = conflicts
            if sid:
                source_updates.append((cid, sid, {key: _text(client.get(key)) for key in SYNC_FIELDS if _text(client.get(key))}))
        elif incoming_index in new_indices:
            # Safe plan guarantees this is a genuinely new row with a stable identity.
            if not _identity_keys(client):
                continue
            target = dict(client)
            cid = str(uuid4())
            target["crmClientId"] = cid
            sid = source_identity(client)
            if sid:
                target["sabySourceId"] = _text(client.get("sabySourceId") or client.get("external_id"))
                target["sabyIdentity"] = sid
                source_updates.append((cid, sid, {key: _text(client.get(key)) for key in SYNC_FIELDS if _text(client.get(key))}))
            merged.append(target)
    return merged, {"matched": plan["matched"], "new": plan["new"], "total": len(merged)}, source_updates
