"""Create tables + seed admin and WCB tech-map graph."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import text

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "api"))

from cryptography.fernet import Fernet
from sqlalchemy import select

from app.config import settings
from app.crypto import encrypt_secret
from app.database import SessionLocal, engine
from app.models import (  # noqa: F401
    Access,
    AuditEvent,
    Base,
    Counterparty,
    MailingCampaign,
    MailingList,
    MailingRecipient,
    MailingSendLog,
    OrgSetting,
    PartnerLeadEvent,
    PlatformSite,
    Project,
    ProjectBoardLink,
    Resource,
    ResourceLink,
    User,
)
from app.fio import apply_fio, split_fio
from app.security import hash_password
from app.services import partner_leads as partner_leads_svc

WCB_ROOT = next((p for p in ROOT.parents if (p / ".worldcash").is_dir()), ROOT.parent)
SECRETS_DIR = ROOT / "secrets"


def _read_json(path: Path) -> dict[str, Any] | None:
    if not path or not path.exists() or not path.is_file():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def _first_json(*candidates: Path) -> tuple[dict[str, Any] | None, Path | None]:
    for path in candidates:
        if not path:
            continue
        data = _read_json(path)
        if data is not None:
            return data, path
    return None, None


def load_beget_hosting() -> dict[str, str]:
    raw_env = (settings.beget_credentials_path or "").strip()
    data, _ = _first_json(
        Path(raw_env) if raw_env else Path(),
        SECRETS_DIR / "beget" / "credentials.local.json",
        WCB_ROOT / ".worldcash" / "integrations" / "beget" / "credentials.local.json",
    )
    if not data:
        return {}
    hosting = data.get("hosting") or {}
    return {
        "login": str(hosting.get("login") or "").strip(),
        "password": str(hosting.get("password") or "").strip(),
        "ftp_host": str(hosting.get("ftp_host") or "").strip(),
    }


def load_regru_wcb() -> dict[str, str]:
    raw_env = (settings.regru_credentials_path or "").strip()
    data, _ = _first_json(
        Path(raw_env) if raw_env else Path(),
        SECRETS_DIR / "regru" / "credentials.local.json",
        Path.home() / ".secrets" / "regru" / "credentials.local.json",
    )
    if not data:
        return {}
    profiles = data.get("profiles") or {}
    profile = profiles.get(settings.regru_profile or "wcb") or profiles.get("wcb") or {}
    return {
        "login": str(profile.get("username") or "").strip(),
        "password": str(profile.get("password") or "").strip(),
    }


def load_saby() -> dict[str, str]:
    data, _ = _first_json(
        SECRETS_DIR / "saby" / "credentials.local.json",
        Path.home() / ".secrets" / "saby" / "credentials.local.json",
    )
    if not data:
        return {}
    return {
        "login": str(data.get("login") or "").strip(),
        "password": str(data.get("password") or "").strip(),
        "theme_name": str(data.get("theme_name") or "").strip(),
        "regulament_id": str(data.get("regulament_id") or "").strip(),
        "bridge_channels": str(data.get("bridge_channels") or "").strip(),
    }


def load_wazzup_meta() -> dict[str, str]:
    raw_env = (settings.wazzup_credentials_path or "").strip()
    data, path = _first_json(
        Path(raw_env) if raw_env else Path(),
        SECRETS_DIR / "wazzup" / "credentials.local.json",
        Path.home() / ".secrets" / "wazzup" / "credentials.local.json",
    )
    if not data:
        return {}
    profile_name = (settings.wazzup_profile or "wcb").strip()
    profile = (data.get("profiles") or {}).get(profile_name) or {}
    return {
        "profile": profile_name,
        "has_api_key": "yes" if str(profile.get("api_key") or "").strip() else "no",
        "login": str(profile.get("login") or "").strip(),
        "password": str(profile.get("password") or "").strip(),
        "portal": str(profile.get("portal") or "https://app.wazzup24.com").strip(),
        "path": str(path) if path else "",
        "default_chat_type": str(profile.get("default_chat_type") or "whatsapp"),
    }


def load_site_admin(site: str = "worldcashbox") -> dict[str, str]:
    """Admin panel login for our Next.js sites (ADMIN_USERNAME / ADMIN_PASSWORD)."""
    data, _ = _first_json(
        SECRETS_DIR / site / "admin.local.json",
        SECRETS_DIR / site / "credentials.local.json",
        Path.home() / ".secrets" / site / "admin.local.json",
        WCB_ROOT / "internal" / "sites" / "worldcashbox" / "secrets" / "admin.local.json",
    )
    if data:
        return {
            "login": str(data.get("login") or data.get("username") or "admin").strip(),
            "password": str(data.get("password") or "").strip(),
            "url": str(data.get("url") or "").strip(),
        }

    env_candidates = [
        WCB_ROOT / "internal" / "sites" / "worldcashbox" / ".env.production",
        WCB_ROOT / "internal" / "sites" / "worldcashbox" / ".env",
    ]
    for env_path in env_candidates:
        if not env_path.is_file():
            continue
        try:
            text = env_path.read_text(encoding="utf-8")
        except OSError:
            continue
        login = "admin"
        password = ""
        for line in text.splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key == "ADMIN_USERNAME" and value:
                login = value
            elif key == "ADMIN_PASSWORD" and value:
                password = value
        if password:
            return {
                "login": login,
                "password": password,
                "url": "https://worldcashbox.ru/admin/login",
            }
    return {}


def load_sport_class_tilda() -> dict[str, str]:
    """Tilda Members login for ЦСП «Спорт-класс»."""
    data, _ = _first_json(
        SECRETS_DIR / "sport-class" / "credentials.local.json",
        WCB_ROOT / "clients" / "sport-class" / "credentials.local.json",
    )
    if not data:
        return {}
    tilda = data.get("tilda") or {}
    return {
        "email": str(tilda.get("email") or "").strip(),
        "password": str(tilda.get("password") or "").strip(),
        "project_id": str(tilda.get("project_id") or "").strip(),
        "members_url": str(tilda.get("members_url") or "https://members.tilda.ru/14155773/").strip(),
    }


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
        for stmt in (
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(64) NOT NULL DEFAULT ''",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_ext VARCHAR(32) NOT NULL DEFAULT ''",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS bitrix_id VARCHAR(64)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS saby_id VARCHAR(64)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name VARCHAR(100) NOT NULL DEFAULT ''",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(100) NOT NULL DEFAULT ''",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS middle_name VARCHAR(100) NOT NULL DEFAULT ''",
            "ALTER TABLE counterparties ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE counterparties ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS status VARCHAR(50) NOT NULL DEFAULT 'active'",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS manager VARCHAR(255) NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS executor VARCHAR(255) NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS repo_url VARCHAR(500) NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS chat_url VARCHAR(500) NOT NULL DEFAULT ''",
            "ALTER TABLE projects ADD COLUMN IF NOT EXISTS scope VARCHAR(50) NOT NULL DEFAULT 'internal'",
            "ALTER TABLE resources ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE resources ADD COLUMN IF NOT EXISTS purpose TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE resources ADD COLUMN IF NOT EXISTS stack_order INTEGER NOT NULL DEFAULT 0",
        ):
            await conn.execute(text(stmt))

    # Backfill FIO parts from legacy single `name` (Фамилия Имя Отчество).
    async with SessionLocal() as db:
        rows = (
            await db.execute(
                select(User).where(
                    User.deleted_at.is_(None),
                    User.first_name == "",
                    User.name != "",
                )
            )
        ).scalars().all()
        for u in rows:
            last, first, middle = split_fio(u.name)
            apply_fio(u, last_name=last, first_name=first, middle_name=middle)
        if rows:
            await db.commit()
            print(f"Backfilled FIO for {len(rows)} user(s)")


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

    beget_creds = load_beget_hosting()
    regru_creds = load_regru_wcb()
    saby_creds = load_saby()
    wazzup_meta = load_wazzup_meta()
    site_admin_creds = load_site_admin("worldcashbox")
    techno_admin_creds = load_site_admin("technostroy")
    sport_tilda_creds = load_sport_class_tilda()
    if not techno_admin_creds.get("password"):
        techno_env = WCB_ROOT / "clients" / "technostroy" / "site" / ".env.production.local"
        if techno_env.is_file():
            try:
                env_text = techno_env.read_text(encoding="utf-8")
            except OSError:
                env_text = ""
            pwd = ""
            for line in env_text.splitlines():
                if line.startswith("ADMIN_PASSWORD="):
                    pwd = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break
            if pwd:
                techno_admin_creds = {
                    "login": "admin",
                    "password": pwd,
                    "url": "https://texnostroy-vl.ru/admin",
                }

    async with SessionLocal() as db:
        existing = (
            await db.execute(select(User).where(User.email == settings.seed_admin_email))
        ).scalar_one_or_none()
        if not existing:
            db.add(
                User(
                    email=settings.seed_admin_email,
                    password_hash=hash_password(settings.seed_admin_password),
                    last_name="",
                    first_name="Админ",
                    middle_name="",
                    name="Админ",
                    role="admin",
                    org_id="wcb",
                    modules=[
                        "knowledge",
                        "board",
                        "content",
                        "analytics",
                        "mailings",
                        "site",
                        "chat",
                    ],
                )
            )
            print(f"Seeded admin {settings.seed_admin_email}")

        # Ensure mailings/chat modules on existing users (additive dogfood)
        users = (await db.execute(select(User).where(User.deleted_at.is_(None)))).scalars().all()
        for u in users:
            mods = list(u.modules) if isinstance(u.modules, list) else []
            changed = False
            if "mailings" not in mods:
                mods.append("mailings")
                changed = True
            if u.role == "admin" and "chat" not in mods:
                mods.append("chat")
                changed = True
            if changed:
                u.modules = mods
                print(f"Updated modules for {u.email}: {mods}")

        from app.services.platform_sites import ensure_worldcashbox_seed

        seeded_site = await ensure_worldcashbox_seed(db)
        await db.commit()
        print(
            f"Platform site seed: {seeded_site.site_key} "
            f"(org={seeded_site.org_id}, version={seeded_site.registry_version})"
        )

        async def ensure_cp(
            name: str,
            type_: str,
            contacts: str,
            notes: str,
            *,
            summary: str = "",
            purpose: str = "",
        ) -> Counterparty:
            row = (await db.execute(select(Counterparty).where(Counterparty.name == name))).scalar_one_or_none()
            if row:
                row.type = type_
                row.contacts = contacts
                row.notes = notes
                row.summary = summary
                row.purpose = purpose
                row.deleted_at = None
                return row
            row = Counterparty(
                name=name,
                type=type_,
                contacts=contacts,
                notes=notes,
                summary=summary,
                purpose=purpose,
            )
            db.add(row)
            await db.flush()
            return row

        async def ensure_project(
            name: str,
            kind: str,
            notes: str,
            *,
            scope: str = "internal",
            summary: str = "",
            purpose: str = "",
            status: str = "active",
            manager: str = "",
            executor: str = "",
            repo_url: str = "",
            chat_url: str = "",
        ) -> Project:
            row = (await db.execute(select(Project).where(Project.name == name))).scalar_one_or_none()
            if row:
                row.kind = kind
                row.scope = scope
                row.notes = notes
                row.summary = summary
                row.purpose = purpose
                row.status = status
                row.manager = manager
                row.executor = executor
                row.repo_url = repo_url
                row.chat_url = chat_url
                row.deleted_at = None
                return row
            row = Project(
                name=name,
                kind=kind,
                scope=scope,
                notes=notes,
                summary=summary,
                purpose=purpose,
                status=status,
                manager=manager,
                executor=executor,
                repo_url=repo_url,
                chat_url=chat_url,
            )
            db.add(row)
            await db.flush()
            return row

        async def rename_resource(old_name: str, new_name: str) -> None:
            if old_name == new_name:
                return
            old_row = (
                await db.execute(select(Resource).where(Resource.name == old_name))
            ).scalar_one_or_none()
            if not old_row:
                return
            clash = (
                await db.execute(select(Resource).where(Resource.name == new_name))
            ).scalar_one_or_none()
            if clash and clash.id != old_row.id:
                return
            old_row.name = new_name
            await db.flush()

        async def ensure_resource(
            *,
            name: str,
            type_: str,
            url: str,
            notes: str,
            is_ours: bool,
            counterparty_id: str | None = None,
            project_id: str | None = None,
            summary: str = "",
            purpose: str = "",
            stack_order: int = 0,
        ) -> Resource:
            row = (await db.execute(select(Resource).where(Resource.name == name))).scalar_one_or_none()
            if row:
                row.type = type_
                row.url = url
                row.notes = notes
                row.is_ours = is_ours
                row.summary = summary
                row.purpose = purpose
                row.stack_order = stack_order
                row.deleted_at = None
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
                summary=summary,
                purpose=purpose,
                stack_order=stack_order,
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
            secret: str | None = None,
        ) -> None:
            row = (
                await db.execute(
                    select(Access).where(
                        Access.resource_id == resource_id,
                        Access.label == label,
                    )
                )
            ).scalar_one_or_none()
            secret_value = (secret or "").strip()
            if row:
                row.login = login
                row.url = url
                row.instructions = instructions
                row.deleted_at = None
                if secret_value and secret_value != "replace-me":
                    row.secret_encrypted = encrypt_secret(secret_value)
                return
            db.add(
                Access(
                    resource_id=resource_id,
                    label=label,
                    login=login,
                    secret_encrypted=encrypt_secret(secret_value or "replace-me"),
                    url=url,
                    instructions=instructions,
                )
            )

        # --- Counterparties ---
        beget = await ensure_cp(
            "Beget",
            "partner",
            "cp.beget.com · support.beget.com · API developer.beget.com",
            "Хостинг + Cloud VPS WCB. Панель cp.beget.com, shared login + Cloud API token. "
            "CLI: tools/beget.py. Секреты: .worldcash/integrations/beget/credentials.local.json "
            "(на Office VPS — secrets/beget/).",
            summary="Хостинг и Cloud VPS, где крутятся сайты и сервисы WCB",
            purpose="Где живут серверы, сайты и панели — отсюда доступы и live-баланс",
        )
        regru = await ensure_cp(
            "Reg.ru",
            "partner",
            "www.reg.ru · API api.reg.ru",
            "Домены WCB (профиль API wcb). CLI: ~/.hub/integrations/regru/regru.py. "
            "Секреты: ~/.secrets/regru/credentials.local.json (Office: secrets/regru/).",
            summary="Регистратор доменов WCB",
            purpose="Кто держит DNS/домены и когда их продлевать",
        )
        wazzup = await ensure_cp(
            "Wazzup",
            "partner",
            "app.wazzup24.com · api.wazzup24.com/v3 · wazzup24.com",
            "Мессенджеры WA / Telegram / MAX. Кабинет партнёра + API v3. "
            "CLI: ~/.hub/integrations/wazzup/wazzup.py. Секреты: ~/.secrets/wazzup/. "
            "Мост MAX→Saby: worldcashbox.ru/admin/wazzup (WAZZUP_BRIDGE.md).",
            summary="Каналы WhatsApp / Telegram / MAX",
            purpose="Мессенджеры для лидов и мост в СБИС",
        )
        saby = await ensure_cp(
            "СБИС (Saby)",
            "partner",
            "online.sbis.ru · тема «CRM и Телефония»",
            "CRM компании + Контакт-центр (WhatsApp/Telegram через Wazzup). "
            "Заявки worldcashbox.ru / evoboxvl.ru → сделки (SABY_* на VPS сайта). "
            "MAX в КЦ не тянется — мост Wazzup→Saby. Уведомления менеджерам — в настройках СБИС.",
            summary="Основная CRM компании",
            purpose="Сделки, контакт-центр, заявки с сайта",
        )
        bitrix = await ensure_cp(
            "Bitrix24",
            "partner",
            "worldcashbox.bitrix24.ru",
            "CRM внедрений / лицензий B24 (не путать с СБИС). "
            "Вебхук WCB: .worldcash/integrations/bitrix/credentials.local.json. "
            "CLI: tools/bitrix.py. Клиентские порталы — clients/<slug>/.",
            summary="Bitrix24: CRM внедрений и лицензий",
            purpose="Воронки внедрения и продления лицензий B24",
        )
        await ensure_cp(
            "АТОЛ",
            "contractor",
            "atol.ru · партнёрский кабинет",
            "Онлайн-кассы / ОФД. Официальный партнёр WCB (см. worldcashbox.ru).",
            summary="Онлайн-кассы и ОФД",
            purpose="Партнёрская линейка касс на витрине",
        )
        await ensure_cp(
            "Эвотор",
            "contractor",
            "evotor.ru",
            "Смарт-терминалы. Официальный партнёр WCB.",
            summary="Смарт-терминалы Эвотор",
            purpose="Партнёрское оборудование на витрине",
        )
        await ensure_cp(
            "POSCenter",
            "contractor",
            "poscenter.ru",
            "POS-оборудование. Официальный партнёр WCB.",
            summary="POS-оборудование",
            purpose="Партнёрская витрина POS",
        )
        await ensure_cp(
            "DataMobile",
            "contractor",
            "scanport.ru / datamobile",
            "ТСД / ПО для склада. Партнёр WCB.",
            summary="ТСД и складское ПО",
            purpose="Партнёрская линейка склада",
        )
        await ensure_cp(
            "Tele2",
            "contractor",
            "tele2.ru · корп. кабинет",
            "Корпоративная связь компании. Логин/пароль — уточнить у ответственного и дописать в Access.",
            summary="Корпоративная мобильная связь",
            purpose="Симки и корп. кабинет связи",
        )
        await ensure_cp(
            "Билайн Cloud PBX",
            "contractor",
            "cloud.beeline.ru",
            "Облачная АТС для клиентских внедрений Bitrix (СТК и др.). "
            "База: .worldcash/integrations/bitrix/kb/beeline-sip-bitrix.md.",
            summary="Облачная АТС Билайн",
            purpose="SIP/телефония в клиентских Bitrix",
        )
        uis = await ensure_cp(
            "UIS",
            "partner",
            "uiscom.ru · Victoria (@Murloc_vic) · TG «uis/ \"ВОРЛДКЭШБОКС\" партнерство»",
            "Виртуальная АТС / телефония + аналитика, интеграция Bitrix24.\n"
            "Партнёрка WCB в работе (чат с 25.08.2026, Карина).\n"
            "ИНН WCB отдан: 2543082240.\n"
            "Сторона WCB в чате: Карина (директор), Александра Иванова (продажи), "
            "Иван и Дмитрий (программисты).\n"
            "Файлы пока в TG (KB без вложений): Битрикс24_+_UIS_.pdf, Инфописьмо.docx, "
            "ul-1152543020629-…pdf (реквизиты UIS).\n"
            "Публично: https://www.uiscom.ru/partnery/ — до 50% сервисы / 8–15% связь.",
            summary="Телефония UIS — партнёрка WCB",
            purpose="Продавать/внедрять UIS клиентам и вести агентский договор",
        )
        yandex = await ensure_cp(
            "Яндекс",
            "partner",
            "metrika.yandex.ru · webmaster.yandex.ru",
            "Метрика + Вебмастер. CLI: tools/yandex.py, tools/marketing.py. "
            "Токены: .yandex/credentials.local.json (не класть OAuth в Access).",
            summary="Метрика и Вебмастер",
            purpose="Аналитика и индексация сайтов WCB",
        )
        google = await ensure_cp(
            "Google",
            "partner",
            "search.google.com/search-console · analytics.google.com",
            "GSC + GA4. CLI: tools/google.py. "
            "Токены: .google/credentials.local.json (не в Access).",
            summary="Search Console и GA4",
            purpose="Поисковая и веб-аналитика",
        )
        stk_cp = await ensure_cp(
            "СТК-Стандарт",
            "contractor",
            "b24-stk-standart.bitrix24.ru · сделка WCB #527",
            "Клиент: внедрение Bitrix24 + Билайн SIP + Farpost. "
            "Папка: clients/stk-standart/ "
            "(TELEPHONY.md, FARPOST.md, credentials.local.json).",
            summary="Клиент СТК: Bitrix + телефония + Farpost",
            purpose="Карточка внедрения и доступы клиента",
        )
        aserebro_cp = await ensure_cp(
            "ASerebro Group",
            "contractor",
            (
                "Вероника (админ CRM): +7 994 024-39-69 · budushee_primoriya_vld@bk.ru\n"
                "aserebro.group@bk.ru · prim.aserebrogroup.ru · aserebrogroup.ru\n"
                "Портал: b24-b52f48.bitrix24.ru · сделка WCB #641\n"
                "Max: max:chat:-77182568065220 (чат «АСеребро»)"
            ),
            (
                "Клиент: ремонт и отделка, 2 региона (Владивосток + Иркутск).\n"
                "Канон кода: clients/aserebro-group/ (монорепо wcb, отдельного GitHub нет).\n"
                "Старый демо-портал b24-m7k964 — архив, не использовать.\n"
                "Лицензия Bitrix24 до ~01.05.2027 (поле сделки WCB #641).\n"
                "\n"
                "Команда WCB: ведущий — Лаумец Дмитрий (laumetsdima@mail.ru); "
                "интеграторы — vl@worldcashbox.ru, laumetsdima@mail.ru.\n"
                "\n"
                "Статус (09.2026):\n"
                "— Готово: 2 воронки, поля, роботы продаж, смарт-процессы, шаблоны DOCX, "
                "Tilda webhook (тест), Wazzup (привязка), фильтры списка (просроченные, бригадиры, Silver).\n"
                "— В работе / открыто: телефония (2 номера ВЛД+ИРК, клиент просил UIS), "
                "роли Wazzup, права по регионам, обучение команды, роботы исполнения, "
                "боевая публикация Tilda webhook, Stworka admin у WCB нет.\n"
                "\n"
                "Особенность заказчика (Max 08–09.2026): до стадии «Договор подписан» "
                "CRM почти не используют — основная работа начинается после подписания.\n"
                "\n"
                "Preflight агента: clients/aserebro-group/PREFLIGHT.md → NOTES.md → "
                "knowledge/bitrix/GOTCHAS.md. Не начинать с REST/Playwright, пока не прочитано."
            ),
            summary="Клиент ASerebro: Bitrix24, 2 региона, ремонт/отделка",
            purpose="Карточка внедрения, доступы и handoff для команды WCB",
        )
        await ensure_cp(
            "Автокартель (ИП Иванов)",
            "contractor",
            "сделка WCB #533 · компания CRM #179",
            "Клиент на продлении лицензии Bitrix (воронка cat 7). "
            "Карточка: worldcashbox.bitrix24.ru/crm/deal/details/533/",
            summary="Клиент на продлении лицензии Bitrix",
            purpose="Сделка продления в воронке лицензий",
        )

        # --- Projects ---
        p_wazzup = await ensure_project(
            "Wazzup партнёрка",
            "partner",
            "Кабинет https://app.wazzup24.com · каналы на +7 994 010-72-72 (WA/TG/MAX). "
            "Логин кабинета в Access ресурса «Wazzup кабинет». "
            "TG партнёров: «Wz группа» (chat_id 5350582892).",
            scope="partner",
            summary="Партнёрский кабинет Wazzup и каналы",
            purpose="Управлять мессенджер-каналами и API",
        )
        p_main = await ensure_project(
            "WorldCashBox сайт",
            "site",
            "Корпоративный сайт worldcashbox.ru",
            scope="internal",
            summary="Корпоративный сайт worldcashbox.ru",
            purpose="Витрина, заявки, админка сайта",
        )
        p_digital = await ensure_project(
            "Digital",
            "site",
            "digital.worldcashbox.ru",
            scope="internal",
            summary="Сайт digital.worldcashbox.ru",
            purpose="Digital-направление WCB",
        )
        p_office = await ensure_project(
            "Office",
            "app",
            "office.worldcashbox.ru — SSO и техкарты",
            scope="internal",
            summary="Внутренний офис: SSO и техкарты",
            purpose="Единый вход команды и база инфраструктуры",
        )
        p_hub = await ensure_project(
            "Content Hub",
            "app",
            "hub.worldcashbox.ru — контент",
            scope="internal",
            summary="Контент-хаб hub.worldcashbox.ru",
            purpose="Контент и публикации",
        )
        p_kanban = await ensure_project(
            "Kanban",
            "app",
            "Доска задач команды · kanban.worldcashbox.ru",
            scope="internal",
            summary="Доска задач kanban.worldcashbox.ru",
            purpose="Видимость работ для команды и руководства",
        )
        p_evobox = await ensure_project(
            "EvoBox",
            "site",
            "evoboxvl.ru",
            scope="client",
            summary="Клиентский/продуктовый сайт evoboxvl.ru",
            purpose="Витрина EvoBox и заявки",
        )
        p_gym = await ensure_project(
            "GymRoom",
            "site",
            "Клиентский gymroom.ru",
            scope="client",
            summary="Клиентский сайт gymroom.ru",
            purpose="Сайт клиента GymRoom",
        )
        p_matskova = await ensure_project(
            "Matskova",
            "site",
            "Клиентские matskova.ru / .com",
            scope="client",
            summary="Клиентские сайты Matskova",
            purpose="Сайты клиента Matskova",
        )
        p_dobro = await ensure_project(
            "Dobrozal",
            "site",
            "Клиентские dobrozal.ru / bobrozal.ru",
            scope="client",
            summary="Клиентские сайты Dobrozal",
            purpose="Сайты клиента Dobrozal",
        )
        p_bitrix = await ensure_project(
            "Bitrix24 CRM WCB",
            "bitrix",
            "Портал https://worldcashbox.bitrix24.ru · воронки 0 (внедрение) и 7 (лицензии).",
            scope="internal",
            summary="Внутренний Bitrix24 WCB",
            purpose="CRM внедрений и лицензий B24",
        )
        p_stk = await ensure_project(
            "СТК Bitrix + телефония",
            "bitrix",
            "Портал клиента b24-stk-standart · Farpost на ИИ VPS /var/www/farpost-bitrix.",
            scope="client",
            summary="Внедрение СТК: Bitrix + SIP + Farpost",
            purpose="Клиентский портал и интеграции СТК",
        )
        p_aserebro = await ensure_project(
            "ASerebro Bitrix",
            "bitrix",
            (
                "Портал https://b24-b52f48.bitrix24.ru/ · сделка WCB #641.\n"
                "Воронки: cat=0 Владивосток (NEW/WON), cat=1 Иркутск (C1:NEW/C1:WON).\n"
                "Сайты Tilda: prim.aserebrogroup.ru → cat 0, aserebrogroup.ru → cat 1.\n"
                "Max-чат с клиентом: max:chat:-77182568065220.\n"
                "\n"
                "=== HANDOFF: с чего начать ===\n"
                "1. PREFLIGHT.md — классификация жалобы, REST vs UI, verify.\n"
                "2. NOTES.md — последние инциденты и открытые вопросы.\n"
                "3. AGENTS.md — маршрут «жалоба → документ → скрипт».\n"
                "4. knowledge/bitrix/GOTCHAS.md — эмпирика B24 (DocGen, роботы, фильтры).\n"
                "\n"
                "=== Две воронки — всегда отдельно ===\n"
                "Владивосток category_id=0, стадии без префикса. "
                "Иркутск category_id=1, стадии с префиксом C1:.\n"
                "Бригадир: UF_CRM_FOREMAN_NAME (ВЛД) / UF_CRM_FOREMAN_IRK (ИРК).\n"
                "Запрещено без явного запроса: «Скопировать роботов на другую воронку» в UI.\n"
                "\n"
                "=== REST vs UI ===\n"
                "REST (scripts/b24_client.py): поля, сделки, бэкфилл дат, отчёты.\n"
                "UI + Playwright: роботы стадий, триггеры, Open Lines, телефония, права CRM.\n"
                "Фильтры списка: automation/setup_deal_list_filters.py (не кликать UI с нуля).\n"
                "Шаблоны DOCX: setup_document_templates.py — только по явному запросу.\n"
                "\n"
                "=== Договор / срок / PDF (частая жалоба) ===\n"
                "Пайплайн: UF_CRM_WORK_DAYS (число) → робот на «Договор подписан» → "
                "UF_CRM_WORK_END_DATE = workdateadd(начало, N раб. дней) + "
                "UF_CRM_WORK_DAYS_MONEY для прописи ~W=Y.\n"
                "CLOSEDATE (календарь «Дата завершения») ≠ UF_CRM_WORK_END_DATE.\n"
                "PDF читает поля на момент генерации — после правок карточки нужна новая генерация.\n"
                "Скрипты: patch_work_end_money_twin.py, setup_contract_end_task.py --sync-dates.\n"
                "Док: docs/11_robot_work_end.md.\n"
                "\n"
                "=== Карта документов ===\n"
                "ТЗ: docs/01_… · для заказчика: docs/02_… · пользователи: docs/08_…\n"
                "Роботы: docs/03_… · Tilda: docs/05_… · Stworka: docs/06_…\n"
                "Wazzup роли: docs/12_… · QA: docs/09_… · БП встреча: docs/10_…\n"
                "\n"
                "=== Скрипты (PowerShell, из clients/aserebro-group) ===\n"
                "scripts/setup_phase1.py … phase3 · setup_lean_deal_card.py --client\n"
                "automation/setup_robots_playwright.py --apply --tier p2\n"
                "automation/setup_deal_list_filters.py · setup_contract_end_task.py --all\n"
                "Playwright профиль: automation/.auth/chrome-profile.\n"
                "\n"
                "=== Инциденты (кратко) ===\n"
                "24–28.08: робот считал календарные дни → переключили на workdateadd (рабочие).\n"
                "28.08: формула с |floatval ломала расчёт → patch_work_end_document_expr.py.\n"
                "01.09: срок не попадал в договор → исправлено, 19 сделок досчитаны.\n"
                "28.08: пресеты фильтров (просроченные, бригадиры ВЛД·/Ирк·, Silver Box).\n"
                "\n"
                "=== Открытые запросы клиента (Max) ===\n"
                "Телефония: 2 номера (ВЛД + ИРК), провайдер — UIS или иной (см. docs/01 §7).\n"
                "Кнопка «договор сдан/акт подписан» — фильтры есть, отдельной стадии нет.\n"
                "Обучение команды — запланировать (Александра WCB).\n"
                "Источник заявки — только в сделке, не дублировать на лиде."
            ),
            scope="client",
            summary="Внедрение ASerebro: Bitrix24, Tilda, Stworka, Wazzup",
            purpose="CRM клиента: договоры, сроки, бригадиры, 2 региона",
            status="active",
            manager="Лаумец Дмитрий Михайлович",
            executor="Лаумец Дмитрий Михайлович · vl@worldcashbox.ru",
            repo_url="clients/aserebro-group",
            chat_url="max:chat:-77182568065220",
        )
        p_marketing = await ensure_project(
            "Маркетинг",
            "other",
            "SEO / Метрика / Вебмастер / GSC / GA4. Живые цифры — /analytics. "
            "CLI: tools/marketing.py. Корень: marketing/.",
            scope="internal",
            summary="SEO и веб-аналитика",
            purpose="Метрики, вебмастера, отчёты",
        )
        p_infra = await ensure_project(
            "Инфра WCB",
            "other",
            "VPS Beget: 45.11.92.217 (сайты) и 155.212.132.213 (Hub/Office/Kanban). "
            "См. .worldcash/deploy/servers.json.",
            scope="infra",
            summary="Серверы и панели инфраструктуры",
            purpose="Где крутятся все сервисы и как зайти по SSH",
        )
        p_amo = await ensure_project(
            "AmoCRM партнёрка",
            "partner",
            "Партнёрская программа AmoCRM.",
            scope="partner",
            summary="Партнёрка AmoCRM",
            purpose="Вести партнёрский статус и интеграции Amo",
        )
        p_uis = await ensure_project(
            "UIS партнёрка",
            "partner",
            "TG: «uis/ \"ВОРЛДКЭШБОКС\" партнерство» (chat_id -5584048490).\n"
            "Контакт UIS: Victoria @Murloc_vic.\n"
            "\n"
            "Статус (03.09.2026):\n"
            "— Материалы: PDF Bitrix24+UIS, сайт, тарифы, справочный центр, канал «UIS говорит».\n"
            "— Встреча: 07.09.2026 10:00 МСК · https://telemost.yandex.ru/j/6287201730\n"
            "— Договор: формируют с первого переданного лида.\n"
            "— Доки ООО: ИНН, ОГРН/лист записи, протокол назначения руководителя, "
            "инфописьмо; обязателен ОКВЭД 73.11 или 82.99.\n"
            "— Кабинета партнёра / Access пока нет — после договора.\n"
            "\n"
            "Ссылки:\n"
            "• https://www.uiscom.ru/\n"
            "• https://www.uiscom.ru/tarify/\n"
            "• https://www.uiscom.ru/academiya/spravochnyj-centr/\n"
            "• https://www.uiscom.ru/partnery/\n"
            "• https://t.me/uiscom_ru",
            scope="partner",
            summary="Агентский договор и материалы UIS",
            purpose="Довести партнёрку до договора и первого лида",
            status="active",
            manager="Карина Александровна",
        )
        p_fn = await ensure_project(
            "Сайт с ФН",
            "site",
            "Сайт с фискальным накопителем (ИП Карпычева). Код: internal/sites/fn-kassa.",
            scope="client",
            summary="Сайт ФН / кассы",
            purpose="Запуск витрины фискальных накопителей",
        )
        p_template = await ensure_project(
            "Типовой сайт",
            "site",
            "Шаблон сайта для быстрого запуска клиентов.",
            scope="client",
            summary="Типовой клиентский сайт",
            purpose="Ускорить запуск однотипных сайтов",
        )
        p_dlp = await ensure_project(
            "Защита от утечек",
            "other",
            "Инициатива по защите конфиденциальных данных.",
            scope="internal",
            summary="Защита от утечек",
            purpose="Снизить риск утечки внутренних данных",
        )
        p_excel = await ensure_project(
            "Excel Manager",
            "app",
            "Внутренний Excel-инструмент (excel-alina).",
            scope="internal",
            summary="Excel-инструмент команды",
            purpose="Сводные таблицы и правки по фидбеку",
        )
        p_chen = await ensure_project(
            "Чэнь Bitrix",
            "bitrix",
            "Клиент Чэнь — документы и настройки Bitrix24.",
            scope="client",
            summary="Внедрение/сопровождение Чэнь на Bitrix24",
            purpose="Документы и портал клиента Чэнь",
        )
        p_techno = await ensure_project(
            "Technostroy",
            "site",
            (
                "Клиент: ООО «Технострой» (ИНН 2537063055, ОГРН 1092537005197), "
                "Владивосток, ул. Ильичева, 20Е, офис 1.\n"
                "Гендиректор на сайте: Тараненко Владислав Александрович "
                "(подтверждено клиентом 24.08.2026).\n"
                "\n"
                "Пакет: визитка (цель A) + формат B по структуре remont125 + SEO S2 + лёгкая своя админка. "
                "КП: 68 000 ₽ разово + сопровождение 5 000 ₽/мес. Дедлайн в ТЗ: 17.08.2026.\n"
                "\n"
                "Материалы: docs/ в clients/technostroy (ТЗ, преза 2023, design-direction, кейсы/фото). "
                "Яндекс.Диск FESCO: https://disk.yandex.ru/d/Jt_6MG9ijHd8LA\n"
                "\n"
                "Условности:\n"
                "— ЦА 50/50 частные лица и юрлица; не сужать оффер «только под бизнес».\n"
                "— remont125 — только структура, не тон квартирного ремонта и не калькулятор.\n"
                "— Именованные объекты и логотипы только из материалов клиента.\n"
                "— CRM нет. Метрика в брифе «нет»; cookie/privacy и SEO на проде дорабатывались.\n"
                "— Онлайн-чат в ТЗ: 31.08 клиенту задан вопрос про форму (мессенджер или виджет на сайте).\n"
                "— Заявки на texnostroy-vl@mail.ru; нужен пароль приложения Mail.ru "
                "(инструкция docs/client-mailru-app-password.md).\n"
                "— Домен texnostroy-vl.ru: согласие клиента 27.08, регистрация через Beget WCB "
                "на реквизиты клиента; SMS на +7 914 653-91-02.\n"
                "— Телефоны на сайте: +7 914 653-91-02, +7 914 961-98-91, +7 914 337-05-17.\n"
                "— Два СРО: строительное и проектное. Раздел портфолио: «Завершённые объекты».\n"
                "— Контент правит клиент через /admin.\n"
                "\n"
                "Чат Max «Создание сайта», chat_id=-77403325145146 "
                "(личный Max Дмитрия; публичной join-ссылки нет).\n"
                "Участники: клиент, Александра (менеджер WCB), Дмитрий.\n"
                "Код: clients/technostroy · GitHub WorldCashBox/technostroy · ветка main."
            ),
            scope="client",
            summary="Сайт Технострой — texnostroy-vl.ru",
            purpose="Витрина, SEO и заявки для строительной компании во Владивостоке",
            status="active",
            manager="Иванова Александра Валерьевна",
            executor="Лаумец Дмитрий Михайлович",
            repo_url="https://github.com/WorldCashBox/technostroy",
            chat_url="max:chat:-77403325145146",
        )
        p_sport = await ensure_project(
            "Sport-class",
            "site",
            (
                "Клиент: АНО ДО «ЦСП «Спорт-класс»», Владивосток.\n"
                "Сайт и обучающий ЛК на Tilda Members — не Bitrix, не GitHub-репозиторий.\n"
                "Код страниц — HTML-блоки в кабинете Tilda; копии хабов: clients/sport-class/docs/hubs/.\n"
                "\n"
                "Платформа и URL:\n"
                "— Сайт: https://anosportclassvl.ru\n"
                "— ЛК ученика: https://anosportclassvl.ru/me\n"
                "— Tilda Members project 14155773: https://members.tilda.ru/14155773/\n"
                "— Тариф Tilda Personal до 08.02.2027 (не Business — REST API Members нет)\n"
                "— DNS: ns1/ns2.tildadns.com · A 176.57.66.60 — хостинг на стороне Tilda, не Beget VPS.\n"
                "\n"
                "Люди:\n"
                "— Наталья Александровна Назаренко — заказчик, владелец аккаунта Tilda sportaero@mail.ru, "
                "+7 914 672-20-38.\n"
                "— Светлана Дроздова — методист, постановщик по ЛК (переписка через WhatsApp Карины).\n"
                "— Карина — WCB, пересылает запросы клиента.\n"
                "— Антон — раньше вёл проект (единственный исполнитель WCB до 09.2026), "
                "обещал клиенту «документы в курсах» (25.08.2026 открыто).\n"
                "— Лаумец Дмитрий — текущий исполнитель WCB с 09.2026.\n"
                "\n"
                "Задача (август 2026): навигация ЛК «как книга» — вход → группы → курсы группы → материалы.\n"
                "Members на /me показывает плоский список курсов+групп; при двух группах всё смешивается.\n"
                "Штатно «сразу после входа только группы» Members не умеет — согласовали хабы групп.\n"
                "\n"
                "Группы Members:\n"
                "— ОФП, дети 3–5 (id 1550325) → главная /program_ofp (хаб ofp-hub.html)\n"
                "— Документооборот ЦСП (id 1628677) → главная хаба документооборота (docs-hub.html)\n"
                "Пять человек (Светлана, Наталья и др.) в обеих группах — отсюда каша на /me.\n"
                "\n"
                "Курсы (доступ через вкладку Курсы у группы, не пункт меню хаба):\n"
                "— Вводный: /members/courses/course455078222412 (лекция Введение: …/vvedenie-690851127903) · группа ОФП\n"
                "— Методика: /members/courses/course841098498688 · группа ОФП · порядок: Вводный первый, Методика вторая\n"
                "— Оформление группового чата · группа Документооборот (не /course-2 если это оболочка)\n"
                "— Планы тренировок — ни к одной группе не привязан, не вешать\n"
                "\n"
                "Сделано 24.08.2026:\n"
                "— Хаб ОФП (/program_ofp) — главная группы ОФП.\n"
                "— Хаб документооборота — главная группы документооборота.\n"
                "— Оболочки course-1 / course-2 не класть в страницы группы (course-1 оказывался тестом, не плеером).\n"
                "\n"
                "Открыто 25.08.2026:\n"
                "Клиент хочет «добавить документ» в курс (PDF/методичка). Отдельного типа лекции «файл» нет.\n"
                "Обход: лекция «Страница проекта» или ссылка в статье / файл на Диске. ДЗ с файлом = сдача учеником.\n"
                "\n"
                "Условности и грабли:\n"
                "— Не деплоить и не пушить клиентское без явной просьбы.\n"
                "— Курс Members ≠ страница сайта. Оболочки course-1 / course-2 не считать плеером курса.\n"
                "— Курс живёт по URL /members/courses/course… — не строка в списке страниц проекта.\n"
                "— Методика (course841098498688) в списке страниц не появлялась — страницу для неё создавать не надо.\n"
                "— Не держать в группе и курс, и оболочку course-1 — дубль одного адреса.\n"
                "— На /me курсы сверху могут остаться; ученикам жать группу.\n"
                "— Хабы: блок T123, отступы = 0 → опубликовать → Группа → Страницы → главная группы.\n"
                "— Секреты: clients/sport-class/credentials.local.json (пароль Tilda не в git/NOTES).\n"
                "\n"
                "Документация: clients/sport-class/README.md · NOTES.md · docs/tilda-members.md · AGENTS.md.\n"
                "Канон: Dev/wcb/clients/sport-class · projects.json sport-class."
            ),
            scope="client",
            summary="ЦСП «Спорт-класс» — anosportclassvl.ru, Tilda Members ЛК",
            purpose="Публичный сайт и обучающий кабинет для учеников ЦСП",
            status="active",
            manager="Карина (WCB, WhatsApp с клиентом)",
            executor="Лаумец Дмитрий Михайлович",
            repo_url="clients/sport-class",
            chat_url="whatsapp:+79146722038",
        )
        p_site_chat = await ensure_project(
            "Site Chat",
            "app",
            "Виджет чата и inbox — chat.worldcashbox.ru.",
            scope="internal",
            summary="Модуль chat платформы",
            purpose="Заявки и переписка с сайта",
        )
        _ = (p_amo, p_fn, p_template, p_dlp, p_excel, p_chen, p_techno, p_sport, p_site_chat)

        # --- Infra / panels ---
        await rename_resource("Beget панель", "Панель")
        await rename_resource("Beget VPS 45.11.92.217", "45.11.92.217")
        await rename_resource("ИИ VPS 155.212.132.213", "155.212.132.213")

        beget_panel = await ensure_resource(
            name="Панель",
            type_="panel",
            url="https://cp.beget.com",
            notes=(
                "VPS и сайты WCB. Shared hosting login + Cloud VPS API. "
                f"FTP: {beget_creds.get('ftp_host') or 'kassavcz.beget.tech'}."
            ),
            summary="Панель Beget: облако, сайты, баланс",
            purpose="Вход в хостинг и live-инвентарь",
            stack_order=10,
            is_ours=True,
            counterparty_id=beget.id,
            project_id=p_infra.id,
        )
        await ensure_link(resource_id=beget_panel.id, role="account_of", counterparty_id=beget.id)
        await ensure_access(
            resource_id=beget_panel.id,
            label="Основной логин",
            login=beget_creds.get("login") or "kassavcz",
            url="https://cp.beget.com",
            instructions=(
                "Панель Beget → Облако / сайты. Не путать пароль панели с Cloud API token.\n"
                "---\n"
                "cloud_vps.api_token · secrets/beget/credentials.local.json · CLI tools/beget.py"
            ),
            secret=beget_creds.get("password"),
        )

        beget_vps = await ensure_resource(
            name="45.11.92.217",
            type_="vps",
            url="ssh://root@45.11.92.217",
            notes=(
                "Основной VPS (Beget Cloud): worldcashbox.ru → /var/www/worldcashbox, "
                "digital.worldcashbox.ru → /var/www/digital.worldcashbox.ru. "
                "SSH: ssh -F internal/sites/worldcashbox/deploy/ssh-config wcb-site (или wcb-digital)."
            ),
            summary="VPS сайтов: worldcashbox / digital",
            purpose="Прод-сервер публичных сайтов",
            stack_order=20,
            is_ours=True,
            counterparty_id=beget.id,
            project_id=p_infra.id,
        )
        await ensure_link(resource_id=beget_vps.id, role="hosted_at", counterparty_id=beget.id)
        await ensure_access(
            resource_id=beget_vps.id,
            label="SSH root",
            login="root",
            url="ssh://root@45.11.92.217",
            instructions=(
                "SSH по ключу (не пароль). Alias: wcb-site / wcb-digital.\n"
                "---\n"
                "deploy/keys/deploy_key · internal/sites/worldcashbox или internal/sites/digital/deploy/ssh-config"
            ),
        )

        vps_ai = await ensure_resource(
            name="155.212.132.213",
            type_="vps",
            url="ssh://root@155.212.132.213",
            notes=(
                "Hub / Office / Kanban / Farpost-bitrix. "
                "Пути: /opt/wcb-content-hub, /opt/wcb-office, /var/www/kanban, "
                "/var/www/farpost-bitrix. SSH: internal/platform/content-hub/deploy/ssh-config → wcb-hub."
            ),
            summary="VPS Hub / Office / Kanban",
            purpose="Внутренние сервисы и Farpost",
            stack_order=30,
            is_ours=True,
            counterparty_id=beget.id,
            project_id=p_infra.id,
        )
        await ensure_link(resource_id=vps_ai.id, role="hosted_at", counterparty_id=beget.id)
        await ensure_access(
            resource_id=vps_ai.id,
            label="SSH root",
            login="root",
            url="ssh://root@155.212.132.213",
            instructions=(
                "SSH по ключу. Alias: wcb-hub.\n"
                "---\n"
                "internal/platform/content-hub/deploy/keys/deploy_key · …/ssh-config"
            ),
        )

        regru_panel = await ensure_resource(
            name="Reg.ru кабинет",
            type_="domain",
            url="https://www.reg.ru/user/",
            notes="Домены компании. API профиль wcb (не personal). Whitelist IP Office: 155.212.132.213.",
            summary="Кабинет доменов Reg.ru",
            purpose="Регистрация и продление доменов WCB",
            stack_order=40,
            is_ours=True,
            counterparty_id=regru.id,
            project_id=p_infra.id,
        )
        await ensure_link(resource_id=regru_panel.id, role="account_of", counterparty_id=regru.id)
        await ensure_access(
            resource_id=regru_panel.id,
            label="Кабинет / API wcb",
            login=regru_creds.get("login") or "avto24vl@mail.ru",
            url="https://www.reg.ru/user/",
            instructions=(
                "Кабинет Reg.ru, профиль компании (wcb).\n"
                "---\n"
                "~/.secrets/regru/credentials.local.json · Office secrets/regru/ · CLI regru.py"
            ),
            secret=regru_creds.get("password"),
        )

        wazzup_panel = await ensure_resource(
            name="Wazzup кабинет",
            type_="panel",
            url="https://app.wazzup24.com",
            notes=(
                "API + кабинет. Каналы (активные): WhatsApp / Telegram / MAX — plainId 79940107272. "
                "Webhook сайта: POST https://worldcashbox.ru/api/wazzup/webhook. "
                f"API key профиль {wazzup_meta.get('profile') or 'wcb'}: "
                f"{'есть' if wazzup_meta.get('has_api_key') == 'yes' else 'нет в secrets'}."
            ),
            summary="Кабинет и API Wazzup",
            purpose="Управление каналами мессенджеров",
            stack_order=10,
            is_ours=True,
            counterparty_id=wazzup.id,
            project_id=p_wazzup.id,
        )
        await ensure_link(resource_id=wazzup_panel.id, role="account_of", counterparty_id=wazzup.id)
        await ensure_access(
            resource_id=wazzup_panel.id,
            label="API / кабинет",
            login=wazzup_meta.get("login") or "vl@worldcashbox.ru",
            url=wazzup_meta.get("portal") or "https://app.wazzup24.com",
            instructions=(
                "Логин/пароль кабинета партнёра Wazzup (app.wazzup24.com).\n"
                "API-ключ — отдельный Access ниже; не светить в чатах.\n"
                "TG-группа партнёров: «Wz группа» (chat_id 5350582892, см. ресурс).\n"
                "---\n"
                "~/.secrets/wazzup/credentials.local.json · Office secrets/wazzup/ · CLI wazzup.py"
            ),
            secret=wazzup_meta.get("password"),
        )
        await ensure_access(
            resource_id=wazzup_panel.id,
            label="API key (профиль wcb)",
            login="api_key · профиль wcb",
            url="https://app.wazzup24.com",
            instructions=(
                "Ключ: кабинет → Интеграция с CRM → API → Подключить.\n"
                "Не светить в чатах / тикетах.\n"
                "---\n"
                "secrets/wazzup/credentials.local.json · CLI wazzup.py channels|webhooks|send"
            ),
        )

        wz_tg = await ensure_resource(
            name="TG «Wz группа»",
            type_="other",
            url="",
            notes=(
                "Партнёрский чат Wazzup · Telegram chat_id 5350582892.\n"
                "Создала Карина Александровна (2026-08-25). "
                "Сторона Wazzup: «Официальная партнерка Wazzup».\n"
                "Экономика (из чата 25–26.08.2026):\n"
                "• комиссия партнёра 35%, после 10 клиентов — до 50%;\n"
                "• клиент платит WCB → 35% себе, остальное на партнёрский баланс → "
                "оплата подписки клиента со скидкой партнёра;\n"
                "• пример счёта-оферты: https://clck.ru/3RkEBc;\n"
                "• клиент 8035-3660 сейчас платит сам (с него комиссия не идёт) — "
                "нужно перевести оплату через партнёрку;\n"
                "• у многих клиентов автоплатёж — отключить перед переводом оплаты через нас.\n"
                "Экспорт: Life/tmp/wz-group-msgs.jsonl (мало сообщений — группа свежая)."
            ),
            summary="Партнёрский Telegram-чат Wazzup",
            purpose="Вопросы партнёрки, комиссия, перевод клиентов на оплату через нас",
            stack_order=15,
            is_ours=True,
            counterparty_id=wazzup.id,
            project_id=p_wazzup.id,
        )
        await ensure_link(resource_id=wz_tg.id, role="uses", counterparty_id=wazzup.id)

        uis_site = await ensure_resource(
            name="UIS сайт",
            type_="site",
            url="https://www.uiscom.ru/",
            notes=(
                "Публичный сайт UIS. Полезные разделы:\n"
                "• тарифы https://www.uiscom.ru/tarify/\n"
                "• справочный центр https://www.uiscom.ru/academiya/spravochnyj-centr/\n"
                "• партнёрка https://www.uiscom.ru/partnery/\n"
                "Презентация Bitrix24+UIS: файл в TG-чате партнёрства "
                "(Битрикс24_+_UIS_.pdf) — в KB вложений пока нет."
            ),
            summary="Сайт и публичные материалы UIS",
            purpose="Тарифы, справка, презентации для продаж",
            stack_order=10,
            is_ours=False,
            counterparty_id=uis.id,
            project_id=p_uis.id,
        )
        await ensure_link(resource_id=uis_site.id, role="account_of", counterparty_id=uis.id)

        uis_partner = await ensure_resource(
            name="UIS партнёрская программа",
            type_="panel",
            url="https://www.uiscom.ru/partnery/",
            notes=(
                "Публичные условия: до 50% за сервисы, 8–15% за связь (юрлица); "
                "у физлиц — фикс за клиента (см. сайт).\n"
                "Договор с WCB ещё не подписан (03.09.2026): ждут первый лид + пакет доков ООО "
                "(ИНН, ОГРН, протокол руководителя, инфописьмо; ОКВЭД 73.11 или 82.99).\n"
                "Инфописьмо.docx и реквизиты UIS (ul-115…pdf) — в TG-чате партнёрства."
            ),
            summary="Условия агентской программы UIS",
            purpose="Помнить экономику и чеклист договора",
            stack_order=12,
            is_ours=False,
            counterparty_id=uis.id,
            project_id=p_uis.id,
        )
        await ensure_link(resource_id=uis_partner.id, role="account_of", counterparty_id=uis.id)

        uis_tg = await ensure_resource(
            name="TG uis/ВОРЛДКЭШБОКС партнерство",
            type_="chat",
            url="",
            notes=(
                "Партнёрский чат UIS · Telegram chat_id -5584048490.\n"
                "Создала Карина 25.08.2026. Сторона UIS: Victoria @Murloc_vic.\n"
                "Встреча 07.09.2026 10:00 МСК: https://telemost.yandex.ru/j/6287201730\n"
                "Файлы в чате: Битрикс24_+_UIS_.pdf, Инфописьмо.docx, ul-1152543020629-…pdf."
            ),
            summary="Партнёрский Telegram-чат UIS",
            purpose="Оперативная переписка по договору и лидам",
            stack_order=15,
            is_ours=True,
            counterparty_id=uis.id,
            project_id=p_uis.id,
        )
        await ensure_link(resource_id=uis_tg.id, role="uses", counterparty_id=uis.id)

        uis_channel = await ensure_resource(
            name="TG «UIS говорит»",
            type_="chat",
            url="https://t.me/uiscom_ru",
            notes=(
                "Публичный канал UIS: статьи, вебинары, полезные материалы. "
                "Рекомендовала Victoria 31.08.2026."
            ),
            summary="Канал UIS с обучающими материалами",
            purpose="Следить за обновлениями продукта и обучениями",
            stack_order=16,
            is_ours=False,
            counterparty_id=uis.id,
            project_id=p_uis.id,
        )
        await ensure_link(resource_id=uis_channel.id, role="uses", counterparty_id=uis.id)

        for ch_name, ch_type, ch_url, ch_notes in (
            (
                "WhatsApp Wazzup 79940107272",
                "bot",
                "https://app.wazzup24.com",
                "transport=whatsapp · channelId 886433eb-8342-4b8c-a358-2dbd04b577e4 · в Контакт-центре Saby.",
            ),
            (
                "Telegram Wazzup 79940107272",
                "bot",
                "https://t.me/WorldCashBox_manager",
                "transport=tgapi · channelId feedf547-7918-4f4c-a033-625e7a0b9cdc · линия @WorldCashBox_manager.",
            ),
            (
                "MAX Wazzup 79940107272",
                "bot",
                "https://worldcashbox.ru/admin/wazzup",
                "transport=max · channelId 72f458f2-81b5-4150-a227-8b7b0ed22b7c · "
                "в Saby КЦ не тянется → мост WAZZUP_BRIDGE (каналы max,maxgroup).",
            ),
        ):
            ch = await ensure_resource(
                name=ch_name,
                type_=ch_type,
                url=ch_url,
                notes=ch_notes,
                is_ours=True,
                counterparty_id=wazzup.id,
                project_id=p_wazzup.id,
            )
            await ensure_link(resource_id=ch.id, role="uses", counterparty_id=wazzup.id)

        tg_bot = await ensure_resource(
            name="Telegram @WorldCashBox_manager",
            type_="bot",
            url="https://t.me/WorldCashBox_manager",
            notes="Публичная TG-линия контакт-центра (тот же канал Wazzup tgapi).",
            is_ours=True,
            project_id=p_wazzup.id,
        )
        await ensure_link(resource_id=tg_bot.id, role="uses", counterparty_id=wazzup.id)

        saby_panel = await ensure_resource(
            name="СБИС online",
            type_="panel",
            url="https://online.sbis.ru",
            notes=(
                "CRM + Контакт-центр + сделки. "
                f"Тема: {saby_creds.get('theme_name') or 'CRM и Телефония'}. "
                f"Регламент ID: {saby_creds.get('regulament_id') or '24517567'}. "
                "Интеграция сайта: SABY_* в /var/www/worldcashbox/.env.production. "
                "Мост MAX: WAZZUP_BRIDGE_SABY=true, каналы max,maxgroup. "
                "Админка моста: https://worldcashbox.ru/admin/wazzup."
            ),
            is_ours=True,
            counterparty_id=saby.id,
            project_id=p_main.id,
        )
        await ensure_link(resource_id=saby_panel.id, role="account_of", counterparty_id=saby.id)
        await ensure_access(
            resource_id=saby_panel.id,
            label="Логин CRM",
            login=saby_creds.get("login") or "(secrets/saby)",
            url="https://online.sbis.ru",
            instructions=(
                "Вход в online.sbis.ru (CRM и Контакт-центр).\n"
                "---\n"
                "secrets/saby/credentials.local.json · на сайте VPS: SABY_LOGIN/PASSWORD/THEME/REGULAMENT"
            ),
            secret=saby_creds.get("password"),
        )

        wazzup_admin = await ensure_resource(
            name="Wazzup→Saby admin",
            type_="panel",
            url="https://worldcashbox.ru/admin/wazzup",
            notes=(
                "UI ответа по MAX/мосту. Webhook POST /api/wazzup/webhook. "
                "Дока: internal/sites/worldcashbox/WAZZUP_BRIDGE.md. Стор data/wazzup-bridge.json."
            ),
            is_ours=True,
            counterparty_id=wazzup.id,
            project_id=p_main.id,
        )
        await ensure_link(resource_id=wazzup_admin.id, role="uses", counterparty_id=saby.id)
        await ensure_link(resource_id=wazzup_admin.id, role="uses", counterparty_id=wazzup.id)

        bitrix_portal = await ensure_resource(
            name="Bitrix24 WCB",
            type_="bitrix",
            url="https://worldcashbox.bitrix24.ru",
            notes=(
                "Портал CRM внедрений. Webhook user #689 (Дмитрий Лаумец). "
                "Воронки: 0 Общая (внедрение), 7 Продления лицензий. "
                "CLI: bitrix.py status|search|deal. "
                "Известные сделки: Автокартель #533, СТК #527, ASerebro #641."
            ),
            is_ours=True,
            counterparty_id=bitrix.id,
            project_id=p_bitrix.id,
        )
        await ensure_link(resource_id=bitrix_portal.id, role="account_of", counterparty_id=bitrix.id)
        await ensure_access(
            resource_id=bitrix_portal.id,
            label="Портал / webhook",
            login="worldcashbox.bitrix24.ru · user #689",
            url="https://worldcashbox.bitrix24.ru",
            instructions=(
                "Вход — аккаунт сотрудника Bitrix24.\n"
                "---\n"
                ".worldcash/integrations/bitrix/credentials.local.json · REST /rest/689/<code>/ · CLI bitrix.py"
            ),
        )

        stk_portal = await ensure_resource(
            name="Bitrix СТК-Стандарт",
            type_="bitrix",
            url="https://b24-stk-standart.bitrix24.ru/",
            notes=(
                "Клиентский портал. Телефония Билайн SIP + Farpost (SOURCE FARPOST1…4). "
                "Сделка WCB #527. Секреты/SIP: clients/stk-standart/credentials.local.json. "
                "Farpost VPS: 155.212.132.213 /var/www/farpost-bitrix."
            ),
            is_ours=False,
            counterparty_id=stk_cp.id,
            project_id=p_stk.id,
        )
        await ensure_link(resource_id=stk_portal.id, role="uses", counterparty_id=bitrix.id)
        await ensure_access(
            resource_id=stk_portal.id,
            label="Портал + vl@",
            login="vl@worldcashbox.ru (2FA recovery в credentials)",
            url="https://b24-stk-standart.bitrix24.ru/",
            instructions=(
                "Портал клиента + вход vl@. При окончании recovery codes — перевыпустить 2FA.\n"
                "---\n"
                "clients/stk-standart/credentials.local.json (пароль + recovery codes)"
            ),
        )

        aserebro_portal = await ensure_resource(
            name="Bitrix ASerebro",
            type_="bitrix",
            url="https://b24-b52f48.bitrix24.ru/",
            notes=(
                "Клиентский портал CRM. Сделка WCB #641.\n"
                "Воронки: /crm/deal/kanban/category/0/ (ВЛД), /category/1/ (ИРК).\n"
                "Интеграторы WCB: vl@worldcashbox.ru, laumetsdima@mail.ru.\n"
                "Admin клиента: Вероника (+7 994 024-39-69) — вход через неё.\n"
                "REST webhook: clients/aserebro-group/credentials.local.json → scripts/b24_client.py.\n"
                "Старый демо b24-m7k964 — не использовать.\n"
                "Лицензия ~01.05.2027."
            ),
            summary="Портал Bitrix24 ASerebro",
            purpose="CRM клиента: сделки, договоры, роботы, документы",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )
        await ensure_link(resource_id=aserebro_portal.id, role="uses", counterparty_id=bitrix.id)
        await ensure_access(
            resource_id=aserebro_portal.id,
            label="Портал + REST",
            login="vl@worldcashbox.ru · webhook в credentials.local.json",
            url="https://b24-b52f48.bitrix24.ru/",
            instructions=(
                "UI: vl@ / laumetsdima@ (2FA). Клиентский admin — через Веронику.\n"
                "REST для скриптов: credentials.local.json (не коммитить).\n"
                "Playwright: automation/.auth/chrome-profile после --login.\n"
                "---\n"
                "clients/aserebro-group/credentials.local.json · scripts/b24_client.py"
            ),
        )

        aserebro_deal = await ensure_resource(
            name="Сделка WCB ASerebro #641",
            type_="bitrix",
            url="https://worldcashbox.bitrix24.ru/crm/deal/details/641/",
            notes=(
                "Коммерческая сделка внедрения в CRM WCB. "
                "Лицензия клиента, сроки, ответственный — смотреть поля сделки."
            ),
            summary="Сделка внедрения в CRM WCB",
            purpose="Коммерция и учёт проекта ASerebro",
            is_ours=True,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )
        await ensure_link(resource_id=aserebro_deal.id, role="uses", counterparty_id=bitrix.id)

        aserebro_repo = await ensure_resource(
            name="ASerebro код",
            type_="repo",
            url="clients/aserebro-group",
            notes=(
                "Канон: C:\\Users\\Dmitry\\Dev\\wcb\\clients\\aserebro-group "
                "(монорепо wcb, отдельного GitHub-репо нет).\n"
                "Preflight: PREFLIGHT.md · инциденты: NOTES.md · агент: AGENTS.md.\n"
                "Автоматизация: automation/*.py · REST: scripts/*.py.\n"
                "Архив июля 2026: wcb/_archive/aserebro-group-snapshot-2026-07/ — устарел."
            ),
            summary="Репозиторий внедрения ASerebro",
            purpose="Скрипты, доки, конфиг роботов, шаблоны",
            is_ours=True,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        aserebro_max = await ensure_resource(
            name="Max чат АСеребро",
            type_="chat",
            url="https://max.ru/c/-77182568065220",
            notes=(
                "Основной чат с заказчиком. chat_id=-77182568065220.\n"
                "Контакт в чате: Вероника (from=278237647).\n"
                "CLI: python ~/.hub/integrations/max-hub/max.py history -77182568065220.\n"
                "Ответы клиенту (черновики): docs/_reply_aserebro_*.md, docs/_reply_veronika_*.md."
            ),
            summary="Max-чат с клиентом ASerebro",
            purpose="Оперативная связь, вопросы по CRM",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        aserebro_tilda_vld = await ensure_resource(
            name="prim.aserebrogroup.ru",
            type_="site",
            url="https://prim.aserebrogroup.ru/",
            notes=(
                "Tilda-сайт Владивосток. Заявки → webhook → CRM cat=0.\n"
                "Webhook (тест): scripts/tilda_webhook_handler.py + ngrok.\n"
                "Боевая публикация URL на формах — у заказчика (открытый вопрос).\n"
                "Пока Tilda→Stworka не отключать (docs/06_stworka_reglament.md).\n"
                "Доступ в Tilda — через заказчика."
            ),
            summary="Сайт ASerebro — Владивосток",
            purpose="Лиды региона ВЛД → CRM",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        aserebro_tilda_irk = await ensure_resource(
            name="aserebrogroup.ru",
            type_="site",
            url="https://aserebrogroup.ru/",
            notes=(
                "Tilda-сайт Иркутск. Заявки → webhook → CRM cat=1.\n"
                "site=aserebrogroup.ru в query webhook. Доступ Tilda — через заказчика."
            ),
            summary="Сайт ASerebro — Иркутск",
            purpose="Лиды региона ИРК → CRM",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        aserebro_stworka = await ensure_resource(
            name="Stworka ASerebro",
            type_="other",
            url="https://stworka.ru/",
            notes=(
                "Обмер, смета, PDF. Связка со сделкой через UF_CRM_STWORKA_LINK + галочки.\n"
                "У WCB прямого admin-доступа нет — только через заказчика.\n"
                "Регламент: clients/aserebro-group/docs/06_stworka_reglament.md."
            ),
            summary="Stworka — сметы и производство",
            purpose="Сметный расчёт, экспорт PDF в CRM",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        aserebro_wazzup = await ensure_resource(
            name="Wazzup ASerebro",
            type_="chat",
            url="https://b24-b52f48.bitrix24.ru/",
            notes=(
                "Интеграция привязана 25.08.2026. Чаты в карточках CRM.\n"
                "Роли (черновик): docs/12_wazzup_roles.md — уточнить с заказчиком.\n"
                "ЛК: Wazzup в Битриксе → «Открыть личный кабинет» → роли сотрудников.\n"
                "WCB партнёрка: app.wazzup24.com (контрагент Wazzup в KB)."
            ),
            summary="WhatsApp/Telegram в CRM через Wazzup",
            purpose="Переписка менеджеров с клиентами",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )
        await ensure_link(resource_id=aserebro_wazzup.id, role="uses", counterparty_id=wazzup.id)

        aserebro_telephony = await ensure_resource(
            name="Телефония ASerebro (план)",
            type_="other",
            url="https://www.uiscom.ru/",
            notes=(
                "Не подключена (09.2026). Клиент просил 2 номера: ВЛД + ИРК (Max 26.08).\n"
                "Вариант: UIS (виртуальная АТС + интеграция Bitrix24) — заявка у провайдера.\n"
                "Эталон SIP у WCB: clients/stk-standart/ (Билайн).\n"
                "REST не создаёт телефонию — только UI/Open Lines."
            ),
            summary="Телефония — в плане",
            purpose="Единые номера регионов в CRM",
            is_ours=False,
            counterparty_id=aserebro_cp.id,
            project_id=p_aserebro.id,
        )

        mail_vl = await ensure_resource(
            name="Почта vl@worldcashbox.ru",
            type_="other",
            url="mailto:vl@worldcashbox.ru",
            notes=(
                "Основная рабочая почта / заявки evobox. Также вход в клиентские Bitrix. "
                "Пароль — у ответственного / в клиентских credentials при необходимости."
            ),
            is_ours=True,
            project_id=p_infra.id,
        )
        await ensure_access(
            resource_id=mail_vl.id,
            label="Ящик",
            login="vl@worldcashbox.ru",
            url="mailto:vl@worldcashbox.ru",
            instructions=(
                "Рабочая почта. При смене пароля — обновить Bitrix 2FA у клиентов.\n"
                "---\n"
                "Пароль не в git; при появлении в secrets — положить сюда."
            ),
        )

        mail_digital = await ensure_resource(
            name="Почта worldcashbox24@mail.ru",
            type_="other",
            url="mailto:worldcashbox24@mail.ru",
            notes="Заявки с digital.worldcashbox.ru.",
            is_ours=True,
            project_id=p_digital.id,
        )
        await ensure_access(
            resource_id=mail_digital.id,
            label="Ящик",
            login="worldcashbox24@mail.ru",
            url="https://e.mail.ru",
            instructions=(
                "Ящик заявок digital. Пароль — у ответственного.\n"
                "---\n"
                "Дописать секрет в Access / secrets при появлении."
            ),
        )

        # --- Sites ---
        sites = [
            (
                "worldcashbox.ru",
                "https://worldcashbox.ru",
                p_main,
                "Metrika 49121116. Цели: lead_form (+ funnel). Формы → Saby CRM. "
                "lead_form Measurement Protocol после лида. Wazzup bridge /admin/wazzup. "
                "VPS 45.11.92.217 /var/www/worldcashbox. Живые цифры: /analytics.",
                True,
                True,
            ),
            (
                "digital.worldcashbox.ru",
                "https://digital.worldcashbox.ru",
                p_digital,
                "Metrika 110560112. Заявки → worldcashbox24@mail.ru. "
                "VPS 45.11.92.217 /var/www/digital.worldcashbox.ru. Живые цифры: /analytics.",
                True,
                True,
            ),
            (
                "office.worldcashbox.ru",
                "https://office.worldcashbox.ru",
                p_office,
                "SSO issuer + техкарты / knowledge. ИИ VPS /opt/wcb-office. Autodeploy push main.",
                False,
                True,
            ),
            (
                "kanban.worldcashbox.ru",
                "https://kanban.worldcashbox.ru",
                p_kanban,
                "Доска задач. Legacy kanban.worldcashboxvl.ru → 301. ИИ VPS /var/www/kanban.",
                False,
                True,
            ),
            (
                "evoboxvl.ru",
                "https://evoboxvl.ru",
                p_evobox,
                "Metrika 110560113. Заявки → vl@worldcashbox.ru + Saby CRM. Живые цифры: /analytics.",
                False,
                False,
            ),
            (
                "texnostroy-vl.ru",
                "https://texnostroy-vl.ru",
                p_techno,
                "Клиентский сайт Технострой. Next.js + лёгкая админка. "
                "VPS 45.11.92.217 /var/www/texnostroy-vl.ru · PM2 technostroy · порт 3040. "
                "Домен на Beget, оформлен на ООО «Технострой».",
                True,
                False,
            ),
            (
                "anosportclassvl.ru",
                "https://anosportclassvl.ru",
                p_sport,
                "Клиентский сайт и ЛК Tilda Members (project 14155773). "
                "DNS ns1/ns2.tildadns.com · A 176.57.66.60 — хостинг Tilda, не Beget. "
                "ЛК: /me · правки в кабинете Tilda, не деплой из git.",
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

        await ensure_link(resource_id=site_by_name["worldcashbox.ru"].id, role="uses", counterparty_id=saby.id)
        await ensure_link(resource_id=site_by_name["worldcashbox.ru"].id, role="uses", counterparty_id=wazzup.id)
        await ensure_access(
            resource_id=site_by_name["worldcashbox.ru"].id,
            label="Админка сайта",
            login=site_admin_creds.get("login") or "admin",
            url=site_admin_creds.get("url") or "https://worldcashbox.ru/admin/login",
            instructions=(
                "Админ-панель каталога worldcashbox.ru (товары, категории, акции, Wazzup).\n"
                "Env на VPS сайта: ADMIN_USERNAME / ADMIN_PASSWORD (.env.production).\n"
                "---\n"
                "secrets/worldcashbox/admin.local.json · internal/sites/worldcashbox/.env.production"
            ),
            secret=site_admin_creds.get("password"),
        )
        await ensure_link(resource_id=site_by_name["evoboxvl.ru"].id, role="uses", counterparty_id=saby.id)
        await ensure_link(
            resource_id=site_by_name["office.worldcashbox.ru"].id,
            role="hosted_at",
            target_resource_id=vps_ai.id,
        )
        await ensure_link(
            resource_id=site_by_name["kanban.worldcashbox.ru"].id,
            role="hosted_at",
            target_resource_id=vps_ai.id,
        )

        # --- Technostroy stack ---
        cp_techno = await ensure_cp(
            "ООО Технострой",
            "client",
            (
                "Владивосток, ул. Ильичева, 20Е, офис 1\n"
                "ИНН 2537063055 · ОГРН 1092537005197\n"
                "Почта: texnostroy-vl@mail.ru\n"
                "Тел.: +7 914 653-91-02, +7 914 961-98-91, +7 914 337-05-17\n"
                "Гендиректор: Тараненко Владислав Александрович"
            ),
            (
                "Клиент сайта texnostroy-vl.ru. Менеджер с нашей стороны — Александра Иванова. "
                "Чат Max «Создание сайта» (chat_id=-77403325145146)."
            ),
            summary="ООО «Технострой» — ремонт и строительство, Владивосток",
            purpose="Заказчик сайта и сопровождения",
        )
        techno_site = site_by_name["texnostroy-vl.ru"]
        techno_site.counterparty_id = cp_techno.id
        techno_site.summary = "Публичный сайт Технострой"
        techno_site.purpose = "Витрина, SEO, форма заявки"
        techno_site.stack_order = 10
        await ensure_link(resource_id=techno_site.id, role="client", counterparty_id=cp_techno.id)
        await ensure_link(resource_id=techno_site.id, role="hosted_at", target_resource_id=beget_vps.id)
        await ensure_access(
            resource_id=techno_site.id,
            label="Админка сайта",
            login=techno_admin_creds.get("login") or "admin",
            url=techno_admin_creds.get("url") or "https://texnostroy-vl.ru/admin",
            instructions=(
                "Лёгкая админка: услуги, объекты, тексты, контакты, пароль.\n"
                "На VPS: data/admin-auth.json и ADMIN_PASSWORD в .env.production.local.\n"
                "Смена пароля — в /admin/settings.\n"
                "---\n"
                "Office secrets/technostroy/admin.local.json · "
                "clients/technostroy/site/.env.production.local"
            ),
            secret=techno_admin_creds.get("password"),
        )

        techno_domain = await ensure_resource(
            name="Домен texnostroy-vl.ru",
            type_="domain",
            url="https://texnostroy-vl.ru",
            notes=(
                "Зарегистрирован через Beget WCB на ООО «Технострой» (согласие клиента 27.08.2026). "
                "SMS-подтверждение на +7 914 653-91-02. Включён в сопровождение."
            ),
            summary="Прод-домен сайта Технострой",
            purpose="Публичный адрес и почтовый бренд",
            stack_order=20,
            is_ours=False,
            counterparty_id=cp_techno.id,
            project_id=p_techno.id,
        )
        await ensure_link(resource_id=techno_domain.id, role="registered_at", counterparty_id=beget.id)
        await ensure_link(resource_id=techno_domain.id, role="dns_at", counterparty_id=beget.id)
        await ensure_link(resource_id=techno_domain.id, role="client", counterparty_id=cp_techno.id)

        techno_mail = await ensure_resource(
            name="Почта texnostroy-vl@mail.ru",
            type_="mail",
            url="mailto:texnostroy-vl@mail.ru",
            notes=(
                "Ящик клиента для заявок с сайта. Обычный пароль не нужен — только пароль приложения Mail.ru "
                "(«Только отправка»). Инструкция клиенту: clients/technostroy/docs/client-mailru-app-password.md. "
                "На 31.08.2026 app-password ещё ждали от клиента."
            ),
            summary="Почта заявок Технострой",
            purpose="Куда уходят лиды с формы",
            stack_order=30,
            is_ours=False,
            counterparty_id=cp_techno.id,
            project_id=p_techno.id,
        )
        await ensure_access(
            resource_id=techno_mail.id,
            label="SMTP app-password",
            login="texnostroy-vl@mail.ru",
            url="https://e.mail.ru",
            instructions=(
                "Пароль приложения Mail.ru для отправки писем с сайта. "
                "Не путать с обычным паролем входа.\n"
                "---\n"
                "Когда клиент пришлёт — положить в secrets/technostroy/mail.local.json "
                "и дописать сюда секрет."
            ),
        )

        await ensure_resource(
            name="Max чат «Создание сайта»",
            type_="chat",
            url="max:chat:-77403325145146",
            notes=(
                "Рабочий чат по сайту. chat_id=-77403325145146. "
                "Участники: клиент (из Техностроя), Александра Иванова, Дмитрий Лаумец. "
                "Публичной join-ссылки нет — открывать из Max по названию или id. "
                "CLI: max.py history -77403325145146"
            ),
            summary="Переписка с клиентом по сайту",
            purpose="Правки, домен, приёмка, доступы",
            stack_order=40,
            is_ours=True,
            counterparty_id=cp_techno.id,
            project_id=p_techno.id,
        )

        await ensure_resource(
            name="Git Technostroy",
            type_="repo",
            url="https://github.com/WorldCashBox/technostroy",
            notes=(
                "Репозиторий сайта. Локальный путь: clients/technostroy. "
                "Ветка main. Деплой: site/scripts/deploy_demo_vps.py → VPS 45.11.92.217. "
                "Правила агента: AGENTS.md + docs/*.md."
            ),
            summary="Код сайта Технострой",
            purpose="Разработка и деплой",
            stack_order=50,
            is_ours=True,
            project_id=p_techno.id,
        )

        # --- Sport-class stack ---
        cp_sport = await ensure_cp(
            "АНО ДО ЦСП «Спорт-класс»",
            "client",
            (
                "Владивосток\n"
                "Наталья Александровна Назаренко — заказчик\n"
                "Тел.: +7 914 672-20-38\n"
                "Tilda: sportaero@mail.ru\n"
                "Методист: Светлана Дроздова (связь через WhatsApp Карины WCB)"
            ),
            (
                "Заказчик сайта anosportclassvl.ru и обучающего ЛК Tilda Members. "
                "Раньше проект вёл только Антон (WCB). С 09.2026 — Лаумец Дмитрий. "
                "Канал с клиентом — WhatsApp через Карину."
            ),
            summary="АНО ДО «ЦСП «Спорт-класс»» — спортивное образование, Владивосток",
            purpose="Заказчик сайта и личного кабинета учеников",
        )
        sport_site = site_by_name["anosportclassvl.ru"]
        sport_site.counterparty_id = cp_sport.id
        sport_site.summary = "Публичный сайт и ЛК Tilda Members"
        sport_site.purpose = "Витрина ЦСП и обучающий кабинет учеников"
        sport_site.stack_order = 10
        sport_site.is_ours = False
        await ensure_link(resource_id=sport_site.id, role="client", counterparty_id=cp_sport.id)

        sport_tilda = await ensure_resource(
            name="Tilda Members 14155773",
            type_="panel",
            url=sport_tilda_creds.get("members_url") or "https://members.tilda.ru/14155773/",
            notes=(
                "Кабинет Tilda Members — сайт, курсы, группы, хабы. Project ID 14155773.\n"
                "Тариф Personal до 08.02.2027 (не Business — API Members недоступен).\n"
                "Редактор сайта: tilda.cc · ЛК: /me на anosportclassvl.ru.\n"
                "Группы: ОФП (1550325), Документооборот (1628677).\n"
                "Документация: clients/sport-class/docs/tilda-members.md"
            ),
            summary="Панель Tilda Members — сайт и курсы",
            purpose="Редактирование сайта, групп, курсов и хабов",
            stack_order=20,
            is_ours=False,
            counterparty_id=cp_sport.id,
            project_id=p_sport.id,
        )
        await ensure_link(resource_id=sport_tilda.id, role="client", counterparty_id=cp_sport.id)
        await ensure_access(
            resource_id=sport_tilda.id,
            label="Аккаунт Tilda",
            login=sport_tilda_creds.get("email") or "sportaero@mail.ru",
            url="https://tilda.cc/login/",
            instructions=(
                "Вход в Tilda (редактор сайта и Members). Аккаунт клиента — sportaero@mail.ru.\n"
                "Members: https://members.tilda.ru/14155773/\n"
                "Не путать с нашим Beget — сайт хостится на Tilda (DNS tildadns.com).\n"
                "---\n"
                "clients/sport-class/credentials.local.json · "
                "Office secrets/sport-class/credentials.local.json"
            ),
            secret=sport_tilda_creds.get("password"),
        )

        sport_domain = await ensure_resource(
            name="Домен anosportclassvl.ru",
            type_="domain",
            url="https://anosportclassvl.ru",
            notes=(
                "NS: ns1.tildadns.com, ns2.tildadns.com · A 176.57.66.60.\n"
                "Домен и хостинг на стороне Tilda, не Beget VPS и не наш сервер."
            ),
            summary="Прод-домен сайта и ЛК Спорт-класс",
            purpose="Публичный адрес сайта и личного кабинета",
            stack_order=30,
            is_ours=False,
            counterparty_id=cp_sport.id,
            project_id=p_sport.id,
        )
        await ensure_link(resource_id=sport_domain.id, role="client", counterparty_id=cp_sport.id)

        await ensure_resource(
            name="WhatsApp клиент (через Карину)",
            type_="chat",
            url="whatsapp:+79146722038",
            notes=(
                "Основной контакт заказчика: +7 914 672-20-38 (Наталья Назаренко).\n"
                "Запросы методиста Светланы Дроздовой пересылает Карина (WCB).\n"
                "Отдельного Max/TG-чата по проекту нет — переписка через WhatsApp."
            ),
            summary="Связь с заказчиком и методистом",
            purpose="Задачи, правки ЛК, согласования хабов",
            stack_order=40,
            is_ours=True,
            counterparty_id=cp_sport.id,
            project_id=p_sport.id,
        )

        await ensure_resource(
            name="Папка clients/sport-class",
            type_="repo",
            url="file://clients/sport-class",
            notes=(
                "Канон документации и HTML-копий хабов. Не GitHub — код страниц в кабинете Tilda.\n"
                "README.md · NOTES.md · AGENTS.md · docs/tilda-members.md · docs/hubs/*.html.\n"
                "Секреты: credentials.local.json (gitignore). Не деплоить без явной просьбы."
            ),
            summary="Документация и копии хабов",
            purpose="Онбординг агента и правки HTML-хабов перед вставкой в Tilda",
            stack_order=50,
            is_ours=True,
            project_id=p_sport.id,
        )

        hub = await ensure_resource(
            name="hub.worldcashbox.ru",
            type_="site",
            url="https://hub.worldcashbox.ru",
            notes="Content Hub; ИИ VPS /opt/wcb-content-hub · IP 155.212.132.213",
            is_ours=True,
            project_id=p_hub.id,
        )
        await ensure_link(resource_id=hub.id, role="registered_at", counterparty_id=regru.id)
        await ensure_link(resource_id=hub.id, role="hosted_at", target_resource_id=vps_ai.id)

        # soft-hide legacy alias if still in DB
        legacy = (
            await db.execute(select(Resource).where(Resource.name == "kanban.worldcashboxvl.ru"))
        ).scalar_one_or_none()
        if legacy and not legacy.deleted_at:
            legacy.notes = (
                "LEGACY → 301 на kanban.worldcashbox.ru. Не использовать как основной URL."
            )
            legacy.url = "https://kanban.worldcashbox.ru"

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
                "worldcashbox: lead_form также через Measurement Protocol после Saby. "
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
                "Кабинет Яндекса WCB. OAuth-токен в Office Access не класть.\n"
                "---\n"
                ".yandex/credentials.local.json · sync на VPS: scripts/sync_yandex_token.py · CLI yandex.py"
            ),
        )

        webmaster = await ensure_resource(
            name="Яндекс.Вебмастер",
            type_="panel",
            url="https://webmaster.yandex.ru/",
            notes=(
                "Хосты: https://worldcashbox.ru, https://digital.worldcashbox.ru, "
                "https://evoboxvl.ru (.yandex/sites.json). "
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
            instructions=(
                "Тот же кабинет Яндекса, что для Метрики.\n"
                "---\n"
                ".yandex/credentials.local.json"
            ),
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
                "Источник: .google/sites.json. CLI: google.py gsc <site>."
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
            instructions=(
                "Google Search Console — токен не в Access.\n"
                "---\n"
                ".google/credentials.local.json"
            ),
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
                "Источник: .google/sites.json."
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
            instructions=(
                "GA4 — те же credentials, что для GSC.\n"
                "---\n"
                ".google/credentials.local.json"
            ),
        )

        for site_name in ("worldcashbox.ru", "digital.worldcashbox.ru", "evoboxvl.ru"):
            site = site_by_name[site_name]
            await ensure_link(resource_id=site.id, role="uses", target_resource_id=metrika.id)
            await ensure_link(resource_id=site.id, role="uses", target_resource_id=webmaster.id)
            await ensure_link(resource_id=site.id, role="uses", target_resource_id=gsc.id)
            await ensure_link(resource_id=site.id, role="uses", target_resource_id=ga4.id)
            await ensure_link(resource_id=site.id, role="uses", counterparty_id=yandex.id)
            await ensure_link(resource_id=site.id, role="uses", counterparty_id=google.id)

        print(
            "Seeded tech maps:",
            f"beget_login={'yes' if beget_creds.get('login') else 'no'}",
            f"regru_login={'yes' if regru_creds.get('login') else 'no'}",
            f"saby_login={'yes' if saby_creds.get('login') else 'no'}",
            f"wazzup_key={wazzup_meta.get('has_api_key') or 'no'}",
            f"wazzup_login={'yes' if wazzup_meta.get('login') else 'no'}",
            f"wazzup_pass={'yes' if wazzup_meta.get('password') else 'no'}",
            f"site_admin={'yes' if site_admin_creds.get('password') else 'no'}",
            f"sport_tilda={'yes' if sport_tilda_creds.get('password') else 'no'}",
        )

        # Passport backfill: summary from notes, default stack_order by type
        type_order = {
            "domain": 10,
            "site": 20,
            "panel": 30,
            "vps": 40,
            "bot": 50,
            "bitrix": 60,
            "hosting": 35,
            "other": 90,
        }
        all_resources = (await db.execute(select(Resource).where(Resource.deleted_at.is_(None)))).scalars().all()
        for res in all_resources:
            if not (res.summary or "").strip() and (res.notes or "").strip():
                first = res.notes.strip().split("\n", 1)[0].strip()
                res.summary = first[:220]
            if not (res.purpose or "").strip():
                res.purpose = "См. заметки и связи"
            if not res.stack_order:
                res.stack_order = type_order.get(res.type, 80)

        # Partner leads claimer defaults (Office UI / bot)
        existing_pl = await partner_leads_svc.get_row(db, "wcb", partner_leads_svc.SETTING_KEY)
        if not existing_pl:
            await partner_leads_svc.put_settings(db, {}, org_id="wcb")
            print("Seeded partner_leads settings (dry_run=true, enabled=false)")

        await db.commit()
    print("Done")


if __name__ == "__main__":
    asyncio.run(main())
