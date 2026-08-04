"""Create tables + seed admin and WCB tech-map graph."""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

from sqlalchemy import text

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from cryptography.fernet import Fernet
from sqlalchemy import select

from app.config import settings
from app.crypto import encrypt_secret
from app.database import SessionLocal, engine
from app.models import Access, Base, Counterparty, Project, Resource, ResourceLink, User
from app.security import hash_password


async def ensure_schema() -> None:
    """create_all + additive columns for existing DBs (no Alembic yet)."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.execute(
            text(
                """
                ALTER TABLE resources
                ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id)
                """
            )
        )


async def main() -> None:
    if not settings.encryption_key:
        key = Fernet.generate_key().decode()
        env_path = ROOT / ".env"
        if not env_path.exists():
            example = (ROOT / ".env.example").read_text(encoding="utf-8")
            env_path.write_text(
                example.replace("ENCRYPTION_KEY=\n", f"ENCRYPTION_KEY={key}\n"),
                encoding="utf-8",
            )
            print("Wrote .env with ENCRYPTION_KEY")
        else:
            print(f"Set ENCRYPTION_KEY={key} in .env and re-run")
            settings.encryption_key = key

    await ensure_schema()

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
                row.type = type_
                row.contacts = contacts
                row.notes = notes
                return row
            row = Counterparty(name=name, type=type_, contacts=contacts, notes=notes)
            db.add(row)
            await db.flush()
            return row

        async def ensure_project(name: str, kind: str, notes: str) -> Project:
            row = (await db.execute(select(Project).where(Project.name == name))).scalar_one_or_none()
            if row:
                row.kind = kind
                row.notes = notes
                return row
            row = Project(name=name, kind=kind, notes=notes)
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
            project_id: str | None = None,
        ) -> Resource:
            row = (await db.execute(select(Resource).where(Resource.name == name))).scalar_one_or_none()
            if row:
                row.type = type_
                row.url = url
                row.notes = notes
                row.is_ours = is_ours
                if counterparty_id is not None:
                    row.counterparty_id = counterparty_id
                if project_id is not None:
                    row.project_id = project_id
                return row
            row = Resource(
                name=name,
                type=type_,
                url=url,
                notes=notes,
                is_ours=is_ours,
                counterparty_id=counterparty_id,
                project_id=project_id,
            )
            db.add(row)
            await db.flush()
            return row

        async def ensure_link(
            *,
            resource_id: str,
            role: str,
            counterparty_id: str | None = None,
            target_resource_id: str | None = None,
        ) -> None:
            stmt = select(ResourceLink).where(
                ResourceLink.resource_id == resource_id,
                ResourceLink.role == role,
            )
            if counterparty_id:
                stmt = stmt.where(ResourceLink.counterparty_id == counterparty_id)
            else:
                stmt = stmt.where(ResourceLink.counterparty_id.is_(None))
            if target_resource_id:
                stmt = stmt.where(ResourceLink.target_resource_id == target_resource_id)
            else:
                stmt = stmt.where(ResourceLink.target_resource_id.is_(None))
            existing_link = (await db.execute(stmt)).scalar_one_or_none()
            if existing_link:
                existing_link.deleted_at = None
                return
            db.add(
                ResourceLink(
                    resource_id=resource_id,
                    role=role,
                    counterparty_id=counterparty_id,
                    target_resource_id=target_resource_id,
                )
            )

        async def ensure_access(
            *,
            resource_id: str,
            label: str,
            login: str,
            url: str,
            instructions: str,
        ) -> None:
            row = (
                await db.execute(
                    select(Access).where(
                        Access.resource_id == resource_id,
                        Access.label == label,
                    )
                )
            ).scalar_one_or_none()
            if row:
                row.login = login
                row.url = url
                row.instructions = instructions
                return
            db.add(
                Access(
                    resource_id=resource_id,
                    label=label,
                    login=login,
                    secret_encrypted=encrypt_secret("replace-me"),
                    url=url,
                    instructions=instructions,
                )
            )

        beget = await ensure_cp("Beget", "partner", "support.beget.com", "Хостинг / VPS WorldCash")
        regru = await ensure_cp("Reg.ru", "partner", "www.reg.ru", "Домены WCB (профиль API wcb)")
        wazzup = await ensure_cp("Wazzup", "partner", "wazzup24.com", "WA / TG / MAX")
        p_wazzup = await ensure_project("Wazzup партнёрка", "partner", "Кабинет: https://app.wazzup24.com")
        saby = await ensure_cp("СБИС (Saby)", "partner", "online.sbis.ru", "CRM и Контакт-центр")
        await ensure_cp("АТОЛ", "contractor", "atol.ru", "Онлайн-кассы / ОФД партнёрка")
        await ensure_cp("Tele2", "contractor", "", "Корпоративная связь")

        yandex = await ensure_cp(
            "Яндекс",
            "partner",
            "metrika.yandex.ru · webmaster.yandex.ru",
            "Метрика + Вебмастер. CLI: tools/yandex.py, tools/marketing.py. "
            "Токены: .yandex/credentials.local.json (не в Office Access).",
        )
        google = await ensure_cp(
            "Google",
            "partner",
            "search.google.com/search-console · analytics.google.com",
            "GSC + GA4. CLI: tools/google.py. "
            "Токены: .google/credentials.local.json (не в Office Access).",
        )

        p_main = await ensure_project("WorldCashBox сайт", "site", "Корпоративный сайт worldcashbox.ru")
        p_digital = await ensure_project("Digital", "site", "digital.worldcashbox.ru")
        p_office = await ensure_project("Office", "app", "office.worldcashbox.ru — SSO и техкарты")
        p_kanban = await ensure_project("Kanban", "app", "Доска задач команды")
        p_evobox = await ensure_project("EvoBox", "site", "evoboxvl.ru")
        p_gym = await ensure_project("GymRoom", "site", "Клиентский gymroom.ru")
        p_matskova = await ensure_project("Matskova", "site", "Клиентские matskova.ru / .com")
        p_dobro = await ensure_project("Dobrozal", "site", "Клиентские dobrozal.ru / bobrozal.ru")
        p_marketing = await ensure_project(
            "Маркетинг",
            "other",
            "SEO / Метрика / Вебмастер / GSC / GA4. Сводка сайтов: worldcashbox, digital, evoboxvl. "
            "Живые цифры — модуль Аналитика (/analytics). CLI: tools/marketing.py status|report. "
            "Корень: marketing/ (AGENTS.md).",
        )

        beget_panel = await ensure_resource(
            name="Beget панель",
            type_="panel",
            url="https://cp.beget.com",
            notes="VPS и сайты WCB",
            is_ours=True,
            counterparty_id=beget.id,
        )
        await ensure_link(resource_id=beget_panel.id, role="account_of", counterparty_id=beget.id)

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

        beget_vps = await ensure_resource(
            name="Beget VPS 45.11.92.217",
            type_="vps",
            url="",
            notes="IP 45.11.92.217 — worldcashbox.ru, digital",
            is_ours=True,
            counterparty_id=beget.id,
            project_id=p_main.id,
        )
        await ensure_link(resource_id=beget_vps.id, role="hosted_at", counterparty_id=beget.id)

        regru_panel = await ensure_resource(
            name="Reg.ru кабинет",
            type_="domain",
            url="https://www.reg.ru/user/",
            notes="Домены компании (API профиль wcb)",
            is_ours=True,
            counterparty_id=regru.id,
        )
        await ensure_link(resource_id=regru_panel.id, role="account_of", counterparty_id=regru.id)

        wazzup_panel = await ensure_resource(
            name="Wazzup кабинет",
            type_="panel",
            url="https://app.wazzup24.com",
            notes="API + кабинет",
            is_ours=True,
            counterparty_id=wazzup.id,
            project_id=p_wazzup.id,
        )
        await ensure_link(resource_id=wazzup_panel.id, role="account_of", counterparty_id=wazzup.id)
        tg_bot = await ensure_resource(
            name="Telegram @WorldCashBox_manager",
            type_="bot",
            url="https://t.me/WorldCashBox_manager",
            notes="Контакт-центр",
            is_ours=True,
            project_id=p_wazzup.id,
        )
        await ensure_link(resource_id=tg_bot.id, role="uses", counterparty_id=wazzup.id)
        await ensure_resource(
            name="СБИС online",
            type_="panel",
            url="https://online.sbis.ru",
            notes="CRM, Контакт-центр, сделки",
            is_ours=True,
            counterparty_id=saby.id,
        )

        sites = [
            (
                "worldcashbox.ru",
                "https://worldcashbox.ru",
                p_main,
                "Metrika 49121116. Цели: lead_form (+ funnel add_to_cart/product_view/cart_open/"
                "assistant_open/order_start, ecommerce). Формы → Saby CRM. "
                "lead_form с сервера (Measurement Protocol) после успешного лида — "
                "не теряется при блокировке ym. Живые цифры: /analytics.",
                True,
                True,
            ),
            (
                "digital.worldcashbox.ru",
                "https://digital.worldcashbox.ru",
                p_digital,
                "Metrika 110560112. Цели: lead_form, assistant_open, assistant_message, phone_click; "
                "автоцель Form submission. Заявки → почта worldcashbox24@mail.ru. "
                "Живые цифры: /analytics.",
                True,
                True,
            ),
            (
                "office.worldcashbox.ru",
                "https://office.worldcashbox.ru",
                p_office,
                "Office SSO + техкарты",
                False,
                True,
            ),
            (
                "kanban.worldcashbox.ru",
                "https://kanban.worldcashbox.ru",
                p_kanban,
                "Доска задач команды",
                False,
                True,
            ),
            (
                "evoboxvl.ru",
                "https://evoboxvl.ru",
                p_evobox,
                "Metrika 110560113. Цель: lead_form. Заявки → vl@worldcashbox.ru + SBIS CRM. "
                "Живые цифры: /analytics.",
                False,
                False,
            ),
            ("gymroom.ru", "https://gymroom.ru", p_gym, "Клиентский; IP 185.215.4.51", False, True),
            ("matskova.ru", "https://matskova.ru", p_matskova, "Клиентский; IP 95.163.244.136", False, True),
            ("matskova.com", "https://matskova.com", p_matskova, "Клиентский; IP 176.57.67.172", False, True),
            ("dobrozal.ru", "https://dobrozal.ru", p_dobro, "Клиентский; IP 176.57.66.36", False, True),
            ("bobrozal.ru", "https://bobrozal.ru", p_dobro, "Клиентский; IP 95.163.244.138", False, True),
        ]

        site_by_name: dict[str, Resource] = {}
        for name, url, project, notes, on_beget, on_regru in sites:
            res = await ensure_resource(
                name=name,
                type_="site",
                url=url,
                notes=notes,
                is_ours=True,
                project_id=project.id,
            )
            site_by_name[name] = res
            if on_beget:
                await ensure_link(resource_id=res.id, role="hosted_at", counterparty_id=beget.id)
            if on_regru:
                await ensure_link(resource_id=res.id, role="registered_at", counterparty_id=regru.id)

        # hub / kanban live on ИИ VPS, not Beget — still registered at Reg.ru via parent domain
        hub = await ensure_resource(
            name="hub.worldcashbox.ru",
            type_="site",
            url="https://hub.worldcashbox.ru",
            notes="Content Hub; IP 155.212.132.213",
            is_ours=True,
            project_id=p_office.id,
        )
        await ensure_link(resource_id=hub.id, role="registered_at", counterparty_id=regru.id)

        # --- Marketing panels ---
        metrika = await ensure_resource(
            name="Яндекс.Метрика",
            type_="panel",
            url="https://metrika.yandex.ru/",
            notes=(
                "Счётчики WCB:\n"
                "• worldcashbox.ru — 49121116\n"
                "• digital.worldcashbox.ru — 110560112\n"
                "• evoboxvl.ru — 110560113\n"
                "Цели JS: lead_form (+ site-specific). "
                "worldcashbox: lead_form также через Measurement Protocol с API после Saby. "
                "CLI: yandex.py metrika <site>; marketing.py status."
            ),
            is_ours=True,
            counterparty_id=yandex.id,
            project_id=p_marketing.id,
        )
        await ensure_link(resource_id=metrika.id, role="account_of", counterparty_id=yandex.id)
        await ensure_access(
            resource_id=metrika.id,
            label="OAuth / API",
            login="(кабинет Яндекса WCB)",
            url="https://metrika.yandex.ru/",
            instructions=(
                "Секреты не хранить в Office. Токен: Dev/wcb/.yandex/credentials.local.json "
                "и на VPS для /analytics (scripts/sync_yandex_token.py). "
                "Обход по тегу Метрики в Вебмастере — только вручную в кабинете."
            ),
        )

        webmaster = await ensure_resource(
            name="Яндекс.Вебмастер",
            type_="panel",
            url="https://webmaster.yandex.ru/",
            notes=(
                "Хосты: https://worldcashbox.ru, https://digital.worldcashbox.ru, "
                "https://evoboxvl.ru (.yandex/sites.json). "
                "Sitemap + verification на сайтах. "
                "Обход счётчика Метрики по тегу — ручной шаг (нет API). "
                "CLI: yandex.py webmaster <site>."
            ),
            is_ours=True,
            counterparty_id=yandex.id,
            project_id=p_marketing.id,
        )
        await ensure_link(resource_id=webmaster.id, role="account_of", counterparty_id=yandex.id)
        await ensure_access(
            resource_id=webmaster.id,
            label="OAuth / API",
            login="(кабинет Яндекса WCB)",
            url="https://webmaster.yandex.ru/",
            instructions="Тот же OAuth, что для Метрики (.yandex/credentials.local.json). Не класть токен в Access.",
        )

        gsc = await ensure_resource(
            name="Google Search Console",
            type_="panel",
            url="https://search.google.com/search-console",
            notes=(
                "Property (gsc_site_url):\n"
                "• https://worldcashbox.ru/\n"
                "• https://digital.worldcashbox.ru/\n"
                "• https://evoboxvl.ru/\n"
                "Источник: .google/sites.json. CLI: google.py gsc <site>; google.py status."
            ),
            is_ours=True,
            counterparty_id=google.id,
            project_id=p_marketing.id,
        )
        await ensure_link(resource_id=gsc.id, role="account_of", counterparty_id=google.id)
        await ensure_access(
            resource_id=gsc.id,
            label="Service account / OAuth",
            login="(Google Cloud WCB)",
            url="https://search.google.com/search-console",
            instructions="Токены: Dev/wcb/.google/credentials.local.json (см. .google/README.md). Не в Office Access.",
        )

        ga4 = await ensure_resource(
            name="Google Analytics 4",
            type_="panel",
            url="https://analytics.google.com/",
            notes=(
                "Properties / measurement:\n"
                "• worldcashbox — property 545686750 · G-F4MZ76NDC6\n"
                "• digital — property 545674228 · G-BMQB4D2E78\n"
                "• evoboxvl — property 545657057 · G-M4Z2M91TCD\n"
                "Источник: .google/sites.json. CLI: google.py status <site>."
            ),
            is_ours=True,
            counterparty_id=google.id,
            project_id=p_marketing.id,
        )
        await ensure_link(resource_id=ga4.id, role="account_of", counterparty_id=google.id)
        await ensure_access(
            resource_id=ga4.id,
            label="Service account / OAuth",
            login="(Google Cloud WCB)",
            url="https://analytics.google.com/",
            instructions="Те же credentials, что для GSC (.google/credentials.local.json).",
        )

        marketing_sites = (
            "worldcashbox.ru",
            "digital.worldcashbox.ru",
            "evoboxvl.ru",
        )
        for site_name in marketing_sites:
            site = site_by_name[site_name]
            await ensure_link(
                resource_id=site.id,
                role="uses",
                target_resource_id=metrika.id,
            )
            await ensure_link(
                resource_id=site.id,
                role="uses",
                target_resource_id=webmaster.id,
            )
            await ensure_link(
                resource_id=site.id,
                role="uses",
                target_resource_id=gsc.id,
            )
            await ensure_link(
                resource_id=site.id,
                role="uses",
                target_resource_id=ga4.id,
            )
            await ensure_link(resource_id=site.id, role="uses", counterparty_id=yandex.id)
            await ensure_link(resource_id=site.id, role="uses", counterparty_id=google.id)

        print("Seeded / updated counterparties, projects, resources, links (incl. marketing)")
        await db.commit()
    print("Done")


if __name__ == "__main__":
    asyncio.run(main())
