"""In-memory SQLite world for Clients API tests (no Postgres required).

Real routers, real SQL; only auth is replaced by an `x-user` header.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

import httpx  # noqa: E402
import sqlalchemy as sa  # noqa: E402
from fastapi import Cookie, Depends, FastAPI, Header, HTTPException  # noqa: E402
from sqlalchemy.dialects.postgresql import JSONB  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402
from sqlalchemy.ext.compiler import compiles  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402
from sqlalchemy.sql import functions  # noqa: E402


@compiles(JSONB, "sqlite")
def _jsonb_sqlite(*_a, **_k) -> str:
    return "JSON"


@compiles(functions.now, "sqlite")
def _now_sqlite(*_a, **_k) -> str:
    return "CURRENT_TIMESTAMP"


from app import models  # noqa: E402
from app.database import get_db  # noqa: E402
from app.dependencies import get_current_user  # noqa: E402
from app.routers import workspaces as ws  # noqa: E402
from app.workspace_policy import default_workspace_roles  # noqa: E402

TABLES = [
    models.User,
    models.Organization,
    models.OrganizationMembership,
    models.OrgSetting,
    models.AuditEvent,
    models.Client,
    models.ClientContact,
    models.ClientContactChannel,
    models.ClientDeal,
    models.ClientInteraction,
    models.Inquiry,
    models.BotProfile,
    models.BotPolicy,
    models.BotTurn,
    models.Product,
    models.PlatformSite,
    models.ProductPlacement,
    models.ClientBranch,
    models.ClientEquipment,
    models.ClientFieldDef,
    models.ClientAccessGrant,
    models.ClientSavedView,
    models.ClientMaintenancePlan,
    models.ClientMaintenanceCompletion,
    models.ClientMaintenanceIssue,
    models.Notification,
    models.NotificationDelivery,
    models.NotificationPreference,
]


class World:
    def __init__(self) -> None:
        self.engine = create_async_engine(
            "sqlite+aiosqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False}
        )
        # SQLite lower() is ASCII-only; Postgres lowercases Cyrillic, so mimic it.
        @sa.event.listens_for(self.engine.sync_engine, "connect")
        def _lower(dbapi_conn, _record):
            dbapi_conn.create_function("lower", 1, lambda v: v.lower() if isinstance(v, str) else v,
                                       deterministic=True)

        self.sessions = async_sessionmaker(self.engine, class_=AsyncSession, expire_on_commit=False)
        self.users: dict[str, models.User] = {}
        self.assignments: dict[str, dict[str, list[str]]] = {}
        self.orgs: dict[str, models.Organization] = {}
        self.client: httpx.AsyncClient | None = None
        # Fake Tasks: task id -> {org, client_id, assignees(set of user ids)}
        self.cards: dict[str, dict] = {}
        self.tasks_down = False

    async def start(self) -> "World":
        async with self.engine.begin() as conn:
            await conn.run_sync(
                lambda c: models.Base.metadata.create_all(c, tables=[t.__table__ for t in TABLES])
            )
        from app.routers import clients as clients_router
        from app.routers import client_maintenance
        from app.routers import requests, chatbots
        from app.routers import products
        from app.routers import task_schedules

        app = self.app = FastAPI()
        app.include_router(clients_router.router, prefix="/api/v1")
        app.include_router(chatbots.router, prefix="/api/v1")
        app.include_router(requests.router, prefix="/api/v1")
        app.include_router(products.router, prefix="/api/v1")
        app.include_router(client_maintenance.router, prefix="/api/v1")
        app.include_router(task_schedules.router, prefix="/api/v1")

        async def _db():
            async with self.sessions() as session:
                yield session

        async def _user(x_user: str | None = Header(default=None), dev_user: str | None = Cookie(default=None), db: AsyncSession = Depends(_db)):
            x_user = x_user or dev_user
            if not x_user:
                raise HTTPException(401, "Not authenticated")
            user = await db.get(models.User, self.users[x_user].id)
            return user

        async def _lookup(request, user, task_id, db=None):
            if self.tasks_down:
                raise clients_router.TasksUnavailable
            card = self.cards.get(task_id)
            if card is None or card["org"] != user.org_id:
                return None
            return {"client_id": card["client_id"], "is_assignee": user.id in card["assignees"]}

        app.dependency_overrides[clients_router.card_lookup] = lambda: _lookup
        app.dependency_overrides[get_db] = _db
        app.dependency_overrides[get_current_user] = _user
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        )
        return self

    async def stop(self) -> None:
        if self.client:
            await self.client.aclose()
        await self.engine.dispose()

    async def add_user(
        self,
        name: str,
        *,
        org: str = "wcb",
        workspace: str | None,
        modules: list[str],
        role: str = "manager",
    ) -> models.User:
        async with self.sessions() as db:
            if org not in self.orgs:
                o = models.Organization(name=org, slug=org, status="active")
                db.add(o)
                await db.flush()
                self.orgs[org] = o
            user = models.User(
                email=f"{name}@{org}.test",
                password_hash="x",
                name=name,
                role=role,
                org_id=org,
                modules=modules,
            )
            db.add(user)
            await db.flush()
            db.add(
                models.OrganizationMembership(
                    organization_id=self.orgs[org].id, user_id=user.id, role=role, status="active"
                )
            )
            if workspace:
                self.assignments.setdefault(org, {})[user.id] = [workspace]
            await db.commit()
            self.users[name] = user
        await self._write_config(org)
        return user

    async def _write_config(self, org: str) -> None:
        config = ws.Configuration(
            roles=default_workspace_roles(org), assignments=self.assignments.get(org, {})
        )
        async with self.sessions() as db:
            row = (
                await db.execute(
                    sa.select(models.OrgSetting).where(
                        models.OrgSetting.org_id == org, models.OrgSetting.key == ws.KEY
                    )
                )
            ).scalar_one_or_none()
            value = config.model_dump(mode="json")
            if row is None:
                db.add(models.OrgSetting(org_id=org, key=ws.KEY, value=value))
            else:
                row.value = value
            await db.commit()

    async def call(self, user: str, method: str, url: str, **kw) -> httpx.Response:
        assert self.client is not None
        return await self.client.request(
            method, f"/api/v1{url}", headers={"x-user": user}, **kw
        )

    def link_card(self, task_id: str, client_id: str, *, org: str = "wcb", assignees: tuple[str, ...] = ()) -> None:
        self.cards[task_id] = {
            "org": org,
            "client_id": client_id,
            "assignees": {self.users[n].id for n in assignees},
        }

    async def audit(self, action: str | None = None) -> list[models.AuditEvent]:
        async with self.sessions() as db:
            q = sa.select(models.AuditEvent).order_by(models.AuditEvent.created_at)
            rows = (await db.execute(q)).scalars().all()
        return [r for r in rows if action is None or r.action == action]
