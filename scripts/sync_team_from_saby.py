# -*- coding: utf-8 -*-
"""Enrich Office users from Saby employee cards (FIO + emails)."""

from __future__ import annotations

import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.fio import apply_fio, split_fio  # noqa: E402
from app.models import User  # noqa: E402

# match by current email → new name / optional new email
UPDATES = [
    {
        "match_emails": ["karishavl@bk.ru", "karina@worldcashbox.ru"],
        "name": "Анищенко Карина Александровна",
        "email": None,  # keep Bitrix personal; Saby has shared vl@
        "saby_id": "9683",
        "position": "ИТ специалист",
        "note": "Saby email: vl@worldcashbox.ru (общий)",
    },
    {
        "match_emails": ["laumetsdima@mail.ru", "dmitry@worldcashbox.ru"],
        "name": "Лаумец Дмитрий Михайлович",
        "email": None,
        "saby_id": "156472",
        "position": "Программист",
    },
    {
        "match_emails": ["sobchak347@gmail.com", "ivan@worldcashbox.ru"],
        "name": "Шутов Иван Павлович",
        "email": None,
        "saby_id": "153483",
        "position": None,
        "note": "Saby also has worldcashbox24@mail.ru",
    },
    {
        "match_emails": ["alexandra@worldcashbox.ru", "ai3137800@gmail.com"],
        "name": "Иванова Александра Валерьевна",
        "email": "ai3137800@gmail.com",
        "saby_id": "133346",
        "position": "Менеджер по продажам",
    },
    {
        "match_emails": ["valeria@worldcashbox.ru"],
        "name": "Канаева Валерия Дмитриевна",
        "email": None,
        "saby_id": "125423",
        "position": "Маркетолог",
        "note": "email в Saby пустой",
    },
    {
        "match_emails": ["alina@worldcashbox.ru", "lyasya15@mail.ru"],
        "name": "Борисова Алина Юрьевна",
        "email": "lyasya15@mail.ru",
        "saby_id": "99289",
        "position": "Менеджер по продажам",
    },
]

OUT = ROOT / "secrets" / "saby-team-sync.local.json"


async def main() -> None:
    report: dict = {"updated": [], "skipped": [], "errors": []}
    async with SessionLocal() as db:
        for row in UPDATES:
            user = None
            for email in row["match_emails"]:
                user = (
                    await db.execute(
                        select(User).where(User.email == email.lower(), User.deleted_at.is_(None))
                    )
                ).scalar_one_or_none()
                if user:
                    break
            if not user:
                report["skipped"].append({"match": row["match_emails"], "reason": "not found"})
                continue

            before = {"email": user.email, "name": user.name}
            last, first, middle = split_fio(row["name"])
            apply_fio(user, last_name=last, first_name=first, middle_name=middle)
            new_email = row.get("email")
            if new_email:
                new_email = new_email.lower().strip()
                clash = (
                    await db.execute(
                        select(User).where(
                            User.email == new_email,
                            User.deleted_at.is_(None),
                            User.id != user.id,
                        )
                    )
                ).scalar_one_or_none()
                if clash:
                    report["errors"].append(
                        {"match": before["email"], "reason": f"{new_email} taken by {clash.name}"}
                    )
                else:
                    user.email = new_email

            report["updated"].append(
                {
                    "before": before,
                    "after": {"email": user.email, "name": user.name},
                    "saby_id": row.get("saby_id"),
                    "position": row.get("position"),
                    "note": row.get("note"),
                }
            )
        await db.commit()

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: len(report[k]) for k in report}))


if __name__ == "__main__":
    env_path = ROOT / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    asyncio.run(main())
