"""Seed demo Office users + sample deals (DEMO_MODE instance)."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.fio import apply_fio
from app.models import Deal, User, UserRole
from app.security import hash_password

ORG = "demo"
MODULES = ["board", "deals"]
# Public demo password — intentional, shown on login screen
DEMO_PASSWORD = "demo2026"

USERS = [
    {
        "email": "maria@demo.worldcashbox.ru",
        "first_name": "Мария",
        "last_name": "",
        "role": UserRole.ADMIN.value,
        "title": "Руководитель",
    },
    {
        "email": "anna@demo.worldcashbox.ru",
        "first_name": "Анна",
        "last_name": "",
        "role": UserRole.MANAGER.value,
        "title": "Менеджер",
    },
    {
        "email": "ivan@demo.worldcashbox.ru",
        "first_name": "Иван",
        "last_name": "",
        "role": UserRole.MANAGER.value,
        "title": "Менеджер",
    },
]

DEALS = [
    ("Комплект касс · Альфа", "ООО «Альфа»", 186000, "talk", "anna@demo.worldcashbox.ru"),
    ("Внедрение учёта · Вектор", "ООО «Вектор»", 420000, "proposal", "anna@demo.worldcashbox.ru"),
    ("ТО и расходники · Норд", "ИП Смирнов", 54000, "new", "ivan@demo.worldcashbox.ru"),
    ("Поставка ТСД · ТехноПлюс", "ООО «ТехноПлюс»", 275000, "talk", "ivan@demo.worldcashbox.ru"),
    ("Абонентское обслуживание", "ООО «Город»", 96000, "won", "anna@demo.worldcashbox.ru"),
    ("Обновление парка касс", "Сеть «Уют»", 610000, "proposal", "ivan@demo.worldcashbox.ru"),
    ("Пилот маркировки", "ООО «Склад 24»", 150000, "lost", "anna@demo.worldcashbox.ru"),
    ("Доп. лицензии ПО", "ООО «Линия»", 38000, "won", "ivan@demo.worldcashbox.ru"),
]


async def main() -> None:
    if not settings.demo_mode:
        print("DEMO_MODE is not enabled — refuse to seed demo data into this instance")
        raise SystemExit(1)

    # Schema must already exist via Alembic (`alembic upgrade head`).

    async with SessionLocal() as db:
        by_email: dict[str, User] = {}
        for spec in USERS:
            existing = (
                await db.execute(select(User).where(User.email == spec["email"]))
            ).scalar_one_or_none()
            if existing:
                apply_fio(existing, first_name=spec["first_name"], last_name=spec["last_name"])
                existing.role = spec["role"]
                existing.org_id = ORG
                existing.modules = list(MODULES)
                existing.password_hash = hash_password(DEMO_PASSWORD)
                by_email[spec["email"]] = existing
                continue
            user = User(
                email=spec["email"],
                password_hash=hash_password(DEMO_PASSWORD),
                role=spec["role"],
                org_id=ORG,
                modules=list(MODULES),
            )
            apply_fio(user, first_name=spec["first_name"], last_name=spec["last_name"])
            db.add(user)
            by_email[spec["email"]] = user

        await db.flush()

        deal_count = (
            await db.execute(select(Deal).where(Deal.org_id == ORG, Deal.deleted_at.is_(None)))
        ).scalars().all()
        if not deal_count:
            for title, client, amount, stage, owner_email in DEALS:
                owner = by_email[owner_email]
                db.add(
                    Deal(
                        org_id=ORG,
                        title=title,
                        client=client,
                        amount=amount,
                        stage=stage,
                        owner_id=owner.id,
                    )
                )

        await db.commit()

    print("Demo seed OK")
    print(f"  password for all: {DEMO_PASSWORD}")
    for spec in USERS:
        print(f"  {spec['title']}: {spec['email']}")


if __name__ == "__main__":
    asyncio.run(main())
