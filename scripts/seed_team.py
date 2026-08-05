"""Seed WCB team users into Office DB. Writes one-time passwords to secrets/team-passwords.local.json (gitignored)."""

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
from app.models import User  # noqa: E402
from app.security import hash_password  # noqa: E402

ALL_MODULES = ["knowledge", "board", "content", "analytics", "site"]

TEAM = [
    {
        "email": "karina@worldcashbox.ru",
        "name": "Карина",
        "role": "admin",
        "modules": ALL_MODULES,
    },
    {
        "email": "dmitry@worldcashbox.ru",
        "name": "Дмитрий",
        "role": "admin",
        "modules": ALL_MODULES,
    },
    {
        "email": "ivan@worldcashbox.ru",
        "name": "Иван",
        "role": "admin",
        "modules": ALL_MODULES,
    },
    {
        "email": "valeria@worldcashbox.ru",
        "name": "Валерия",
        "role": "manager",
        "modules": ["knowledge", "content", "site"],
    },
    {
        "email": "alina@worldcashbox.ru",
        "name": "Алина",
        "role": "manager",
        "modules": ["knowledge"],
    },
    {
        "email": "alexandra@worldcashbox.ru",
        "name": "Александра",
        "role": "manager",
        "modules": ["knowledge"],
    },
]

OUT_PATH = ROOT / "secrets" / "team-passwords.local.json"


async def main() -> None:
    created: list[dict] = []
    updated: list[dict] = []

    async with SessionLocal() as db:
        for row in TEAM:
            email = row["email"].lower()
            existing = (
                await db.execute(select(User).where(User.email == email, User.deleted_at.is_(None)))
            ).scalar_one_or_none()
            if existing:
                existing.name = row["name"]
                existing.role = row["role"]
                existing.modules = list(row["modules"])
                updated.append(
                    {
                        "email": email,
                        "name": row["name"],
                        "password": None,
                        "note": "modules/role updated, password unchanged",
                    }
                )
                continue
            password = token_urlsafe(12)
            db.add(
                User(
                    email=email,
                    name=row["name"],
                    role=row["role"],
                    modules=list(row["modules"]),
                    password_hash=hash_password(password),
                    org_id="wcb",
                )
            )
            created.append({"email": email, "name": row["name"], "password": password})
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
