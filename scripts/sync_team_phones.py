# -*- coding: utf-8 -*-
"""Fill Office user phones + external CRM ids from Saby/Bitrix mapping.

Does not touch positions (Saby titles can be wrong).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select  # noqa: E402

from app.database import SessionLocal  # noqa: E402
from app.models import User  # noqa: E402

OUT = ROOT / "secrets" / "team-phones-sync.local.json"


def normalize_mobile(raw: str) -> str:
    digits = re.sub(r"\D", "", raw or "")
    if not digits:
        return ""
    if len(digits) == 11 and digits.startswith("8"):
        digits = "7" + digits[1:]
    if len(digits) == 10:
        digits = "7" + digits
    if len(digits) == 11 and digits.startswith("7"):
        return f"+{digits[0]} ({digits[1:4]}) {digits[4:7]}-{digits[7:9]}-{digits[9:11]}"
    return raw.strip()


# match any of emails → phone / ext / ids
UPDATES: list[dict] = [
    {
        "emails": ["karishavl@bk.ru", "karina@worldcashbox.ru"],
        "phone": "+7 (924) 730-21-18",
        "phone_ext": "6658",
        "bitrix_id": "9",
        "saby_id": "9683",
    },
    {
        "emails": ["laumetsdima@mail.ru", "dmitry@worldcashbox.ru"],
        "phone": "+7 (962) 091-32-78",
        "phone_ext": "1006",
        "bitrix_id": "689",
        "saby_id": "156472",
    },
    {
        "emails": ["sobchak347@gmail.com", "ivan@worldcashbox.ru"],
        "phone": "+7 (919) 534-54-76",
        "phone_ext": "1003",
        "bitrix_id": "619",
        "saby_id": "153483",
    },
    {
        "emails": ["ai3137800@gmail.com", "alexandra@worldcashbox.ru"],
        "phone": "+7 (908) 459-20-65",
        "phone_ext": "6682",
        "bitrix_id": "611",
        "saby_id": "133346",
    },
    {
        "emails": ["valeria@worldcashbox.ru"],
        "phone": "",
        "phone_ext": "",
        "bitrix_id": None,
        "saby_id": "125423",
    },
    {
        "emails": ["lyasya15@mail.ru", "alina@worldcashbox.ru"],
        "phone": "+7 (902) 068-55-85",
        "phone_ext": "8578",
        "bitrix_id": None,
        "saby_id": "99289",
    },
]


async def main() -> None:
    report: dict = {"updated": [], "skipped": []}
    async with SessionLocal() as db:
        for row in UPDATES:
            user = None
            for email in row["emails"]:
                user = (
                    await db.execute(
                        select(User).where(User.email == email.lower(), User.deleted_at.is_(None))
                    )
                ).scalar_one_or_none()
                if user:
                    break
            if not user:
                report["skipped"].append({"emails": row["emails"]})
                continue

            before = {
                "email": user.email,
                "phone": user.phone,
                "phone_ext": user.phone_ext,
                "bitrix_id": user.bitrix_id,
                "saby_id": user.saby_id,
            }
            if row.get("phone") is not None:
                if row["phone"]:
                    user.phone = normalize_mobile(row["phone"])
            if row.get("phone_ext"):
                user.phone_ext = str(row["phone_ext"]).strip()
            if row.get("bitrix_id"):
                user.bitrix_id = str(row["bitrix_id"])
            if row.get("saby_id"):
                user.saby_id = str(row["saby_id"])

            report["updated"].append(
                {
                    "before": before,
                    "after": {
                        "email": user.email,
                        "phone": user.phone,
                        "phone_ext": user.phone_ext,
                        "bitrix_id": user.bitrix_id,
                        "saby_id": user.saby_id,
                    },
                }
            )
        await db.commit()

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"updated": len(report["updated"]), "skipped": len(report["skipped"])}))


if __name__ == "__main__":
    env_path = ROOT / ".env"
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    asyncio.run(main())
