"""Seed / refresh WCB team users into Office DB.

Source of truth for FIO / personal emails: Bitrix24 portal (user.get).
Corporate @worldcashbox.ru kept only when Bitrix has no email.

Writes one-time passwords for *new* users to secrets/team-passwords.local.json (gitignored).
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from secrets import token_urlsafe

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.fio import apply_fio, format_fio, split_fio  # noqa: E402
from app.models import User  # noqa: E402
from app.security import hash_password  # noqa: E402

ALL_MODULES = ["knowledge", "board", "content", "analytics", "mailings", "site"]

# Bitrix + Saby synced where possible (phones/ids via sync_team_phones.py).
TEAM = [
    {
        "email": "karishavl@bk.ru",
        "last_name": "Анищенко",
        "first_name": "Карина",
        "middle_name": "Александровна",
        "role": "admin",
        "modules": ALL_MODULES,
        "phone": "+7 (924) 730-21-18",
        "phone_ext": "6658",
        "bitrix_id": "9",
        "saby_id": "9683",
        "aliases": ["karina@worldcashbox.ru"],
    },
    {
        "email": "laumetsdima@mail.ru",
        "last_name": "Лаумец",
        "first_name": "Дмитрий",
        "middle_name": "Михайлович",
        "role": "admin",
        "modules": ALL_MODULES,
        "phone": "+7 (962) 091-32-78",
        "phone_ext": "1006",
        "bitrix_id": "689",
        "saby_id": "156472",
        "aliases": ["dmitry@worldcashbox.ru"],
    },
    {
        "email": "sobchak347@gmail.com",
        "last_name": "Шутов",
        "first_name": "Иван",
        "middle_name": "Павлович",
        "role": "admin",
        "modules": ALL_MODULES,
        "phone": "+7 (919) 534-54-76",
        "phone_ext": "1003",
        "bitrix_id": "619",
        "saby_id": "153483",
        "aliases": ["ivan@worldcashbox.ru"],
    },
    {
        "email": "ai3137800@gmail.com",
        "last_name": "Иванова",
        "first_name": "Александра",
        "middle_name": "Валерьевна",
        "role": "manager",
        "modules": ["knowledge"],
        "phone": "+7 (908) 459-20-65",
        "phone_ext": "6682",
        "bitrix_id": "611",
        "saby_id": "133346",
        "aliases": ["alexandra@worldcashbox.ru"],
    },
    {
        "email": "valeria@worldcashbox.ru",
        "last_name": "Канаева",
        "first_name": "Валерия",
        "middle_name": "Дмитриевна",
        "role": "manager",
        "modules": ["knowledge", "content", "site"],
        "saby_id": "125423",
        "aliases": [],
        "note": "Saby: email в карточке пустой",
    },
    {
        "email": "lyasya15@mail.ru",
        "last_name": "Борисова",
        "first_name": "Алина",
        "middle_name": "Юрьевна",
        "role": "manager",
        "modules": ["knowledge"],
        "phone": "+7 (902) 068-55-85",
        "phone_ext": "8578",
        "saby_id": "99289",
        "aliases": ["alina@worldcashbox.ru"],
    },
]

OUT_PATH = ROOT / "secrets" / "team-passwords.local.json"


async def main() -> None:
    created: list[dict] = []
    updated: list[dict] = []

    async with SessionLocal() as db:
        for row in TEAM:
            email = row["email"].lower()
            aliases = [a.lower() for a in row.get("aliases") or []]
            existing = (
                await db.execute(select(User).where(User.email == email, User.deleted_at.is_(None)))
            ).scalar_one_or_none()
            if not existing:
                for alias in aliases:
                    existing = (
                        await db.execute(
                            select(User).where(User.email == alias, User.deleted_at.is_(None))
                        )
                    ).scalar_one_or_none()
                    if existing:
                        break
            if existing:
                last = row.get("last_name")
                first = row.get("first_name")
                middle = row.get("middle_name")
                if not first and row.get("name"):
                    last, first, middle = split_fio(row["name"])
                apply_fio(
                    existing,
                    last_name=last or "",
                    first_name=first or "",
                    middle_name=middle or "",
                )
                existing.role = row["role"]
                existing.modules = list(row["modules"])
                if row.get("phone"):
                    existing.phone = row["phone"]
                if row.get("phone_ext"):
                    existing.phone_ext = row["phone_ext"]
                if row.get("bitrix_id"):
                    existing.bitrix_id = str(row["bitrix_id"])
                if row.get("saby_id"):
                    existing.saby_id = str(row["saby_id"])
                if existing.email != email:
                    clash = (
                        await db.execute(
                            select(User).where(
                                User.email == email,
                                User.deleted_at.is_(None),
                                User.id != existing.id,
                            )
                        )
                    ).scalar_one_or_none()
                    if not clash:
                        existing.email = email
                updated.append(
                    {
                        "email": existing.email,
                        "name": existing.name,
                        "password": None,
                        "note": "profile synced from team seed",
                    }
                )
                continue
            last = row.get("last_name") or ""
            first = row.get("first_name") or ""
            middle = row.get("middle_name") or ""
            if not first and row.get("name"):
                last, first, middle = split_fio(row["name"])
            password = token_urlsafe(12)
            db.add(
                User(
                    email=email,
                    last_name=last,
                    first_name=first,
                    middle_name=middle,
                    name=format_fio(last, first, middle),
                    phone=row.get("phone") or "",
                    phone_ext=row.get("phone_ext") or "",
                    role=row["role"],
                    modules=list(row["modules"]),
                    bitrix_id=str(row["bitrix_id"]) if row.get("bitrix_id") else None,
                    saby_id=str(row["saby_id"]) if row.get("saby_id") else None,
                    password_hash=hash_password(password),
                    org_id="wcb",
                )
            )
            created.append(
                {"email": email, "name": format_fio(last, first, middle), "password": password}
            )
        await db.commit()

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "created": created,
        "updated": updated,
        "login_url": "https://office.worldcashbox.ru/login",
        "note": "One-time passwords for newly created users. Do not commit this file.",
    }
    if OUT_PATH.exists() and not created:
        try:
            prev = json.loads(OUT_PATH.read_text(encoding="utf-8"))
            if prev.get("created"):
                payload["created"] = prev["created"]
        except Exception:
            pass

    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Created: {len(created)}, updated: {len(updated)}")
    print(f"Passwords file: {OUT_PATH}")


if __name__ == "__main__":
    asyncio.run(main())
