"""Create tables + seed admin and sample tech cards."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from cryptography.fernet import Fernet
from sqlalchemy import select

from app.config import settings
from app.crypto import encrypt_secret
from app.database import SessionLocal, engine
from app.models import Access, Base, Counterparty, Resource, User
from app.security import hash_password


async def main() -> None:
    if not settings.encryption_key:
        key = Fernet.generate_key().decode()
        env_path = ROOT / ".env"
        if not env_path.exists():
            example = (ROOT / ".env.example").read_text(encoding="utf-8")
            env_path.write_text(example.replace("ENCRYPTION_KEY=\n", f"ENCRYPTION_KEY={key}\n"), encoding="utf-8")
            print(f"Wrote .env with ENCRYPTION_KEY")
        else:
            print(f"Set ENCRYPTION_KEY={key} in .env and re-run")
            # continue with ephemeral for this run
            settings.encryption_key = key

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with SessionLocal() as db:
        existing = (
            await db.execute(select(User).where(User.email == settings.seed_admin_email))
        ).scalar_one_or_none()
        if not existing:
            db.add(
                User(
                    email=settings.seed_admin_email,
                    password_hash=hash_password(settings.seed_admin_password),
                    name="Админ",
                    role="admin",
                    org_id="wcb",
                    modules=["knowledge", "board", "content", "analytics"],
                )
            )
            print(f"Seeded admin {settings.seed_admin_email}")

        async def ensure_cp(name: str, type_: str, contacts: str, notes: str) -> Counterparty:
            row = (await db.execute(select(Counterparty).where(Counterparty.name == name))).scalar_one_or_none()
            if row:
                return row
            row = Counterparty(name=name, type=type_, contacts=contacts, notes=notes)
            db.add(row)
            await db.flush()
            return row

        async def ensure_resource(
            *,
            name: str,
            type_: str,
            url: str,
            notes: str,
            is_ours: bool,
            counterparty_id: str | None = None,
        ) -> Resource:
            row = (await db.execute(select(Resource).where(Resource.name == name))).scalar_one_or_none()
            if row:
                return row
            row = Resource(
                name=name,
                type=type_,
                url=url,
                notes=notes,
                is_ours=is_ours,
                counterparty_id=counterparty_id,
            )
            db.add(row)
            await db.flush()
            return row

        beget = await ensure_cp("Beget", "partner", "support.beget.com", "Хостинг / VPS WorldCash")
        regru = await ensure_cp("Reg.ru", "partner", "www.reg.ru", "Домены")
        wazzup = await ensure_cp("Wazzup", "partner", "wazzup24.com", "Мессенджеры WhatsApp / Telegram / MAX")
        saby = await ensure_cp("СБИС (Saby)", "partner", "online.sbis.ru", "CRM и Контакт-центр")
        await ensure_cp("АТОЛ", "contractor", "atol.ru", "Онлайн-кассы / ОФД партнёрка")
        await ensure_cp("Tele2", "contractor", "", "Корпоративная связь")

        beget_panel = await ensure_resource(
            name="Beget панель",
            type_="panel",
            url="https://cp.beget.com",
            notes="VPS и сайты",
            is_ours=True,
            counterparty_id=beget.id,
        )
        if not (
            await db.execute(select(Access).where(Access.resource_id == beget_panel.id))
        ).scalar_one_or_none():
            db.add(
                Access(
                    resource_id=beget_panel.id,
                    label="Основной логин",
                    login="(указать в Office)",
                    secret_encrypted=encrypt_secret("replace-me"),
                    url="https://cp.beget.com",
                    instructions="Панель Beget → VPS / сайты",
                )
            )

        await ensure_resource(
            name="Reg.ru кабинет",
            type_="domain",
            url="https://www.reg.ru/user/",
            notes="Домены компании",
            is_ours=True,
            counterparty_id=regru.id,
        )
        await ensure_resource(
            name="Wazzup кабинет",
            type_="panel",
            url="https://app.wazzup24.com",
            notes="Каналы WA / TG / MAX, API-ключ один на интеграцию",
            is_ours=True,
            counterparty_id=wazzup.id,
        )
        await ensure_resource(
            name="СБИС online",
            type_="panel",
            url="https://online.sbis.ru",
            notes="CRM, Контакт-центр, сделки",
            is_ours=True,
            counterparty_id=saby.id,
        )
        await ensure_resource(
            name="worldcashbox.ru",
            type_="site",
            url="https://worldcashbox.ru",
            notes="Корпоративный сайт, формы → сделки",
            is_ours=True,
        )
        await ensure_resource(
            name="digital.worldcashbox.ru",
            type_="site",
            url="https://digital.worldcashbox.ru",
            notes="Digital-направление",
            is_ours=True,
        )
        await ensure_resource(
            name="evoboxvl.ru",
            type_="site",
            url="https://evoboxvl.ru",
            notes="EvoBox",
            is_ours=True,
        )
        await ensure_resource(
            name="kanban.worldcashboxvl.ru",
            type_="site",
            url="https://kanban.worldcashboxvl.ru",
            notes="Доска задач команды",
            is_ours=True,
        )
        await ensure_resource(
            name="Telegram @WorldCashBox_manager",
            type_="bot",
            url="https://t.me/WorldCashBox_manager",
            notes="Линия WorldCashBox в Контакт-центре",
            is_ours=True,
        )
        print("Seeded / updated counterparties and resources")

        await db.commit()
    print("Done")


if __name__ == "__main__":
    asyncio.run(main())
