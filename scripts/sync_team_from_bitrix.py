# -*- coding: utf-8 -*-
"""Sync Office users from Bitrix24 employee cards (name/email)."""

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

# Match by current Office email → Bitrix-sourced fields.
# Skip system admin@ and people not found in Bitrix.
UPDATES: list[dict] = [
    {
        "match_email": "karina@worldcashbox.ru",
        "name": "Анищенко Карина",
        "email": "karishavl@bk.ru",
        "bitrix_id": "9",
        "position": "Исполнительный директор",
        "department": "Руководство",
        "phone": None,
    },
    {
        "match_email": "dmitry@worldcashbox.ru",
        "name": "Лаумец Дмитрий Михайлович",
        "email": "laumetsdima@mail.ru",
        "bitrix_id": "689",
        "position": None,
        "department": "Руководство",
        "phone": None,
    },
    {
        "match_email": "ivan@worldcashbox.ru",
        "name": "Шутов Иван",
        "email": "sobchak347@gmail.com",
        "bitrix_id": "619",
        "position": None,
        "department": "Разработка и внедрение CRM",
        "phone": None,
    },
    {
        "match_email": "alexandra@worldcashbox.ru",
        "name": "Иванова Александра",
        "email": None,  # no email in Bitrix
        "bitrix_id": "611",
        "position": None,
        "department": "Отдел продаж",
        "phone": "+79084592065",
    },
]

OUT = ROOT / "secrets" / "bitrix-team-sync.local.json"


async def main() -> None:
    report: dict = {"updated": [], "skipped": [], "errors": []}

    async with SessionLocal() as db:
        for row in UPDATES:
            match = row["match_email"].lower()
            user = (
                await db.execute(select(User).where(User.email == match, User.deleted_at.is_(None)))
            ).scalar_one_or_none()
            if not user:
                # maybe already synced to Bitrix email
                target_email = (row.get("email") or "").lower()
                if target_email:
                    user = (
                        await db.execute(
                            select(User).where(User.email == target_email, User.deleted_at.is_(None))
                        )
                    ).scalar_one_or_none()
            if not user:
                report["skipped"].append({"match_email": match, "reason": "not found"})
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
                        {
                            "match_email": match,
                            "reason": f"email {new_email} already taken by {clash.name}",
                        }
                    )
                else:
                    user.email = new_email

            report["updated"].append(
                {
                    "id": user.id,
                    "before": before,
                    "after": {"email": user.email, "name": user.name},
                    "bitrix_id": row["bitrix_id"],
                    "position": row.get("position"),
                    "department": row.get("department"),
                    "phone": row.get("phone"),
                }
            )

        await db.commit()

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"updated": len(report["updated"]), "skipped": len(report["skipped"]), "errors": len(report["errors"])}))


if __name__ == "__main__":
    # Allow running on VPS with /opt/wcb-office layout
    env_path = ROOT / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    asyncio.run(main())
