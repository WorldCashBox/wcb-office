import logging
import os
from contextlib import AsyncExitStack, asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.routing import Route

from app.config import settings
from app.desk.routers import (
    agents as desk_agents,
    bb as desk_bb,
    channels as desk_channels,
    conversations as desk_conversations,
    crm as desk_crm,
    demo as desk_demo,
    desktop_tasks as desk_desktop_tasks,
    email_inbound as desk_email_inbound,
    followups as desk_followups,
    followups_run as desk_followups_run,
    handoffs as desk_handoffs,
    knowledge as desk_knowledge,
    logs as desk_logs,
    orgs as desk_orgs,
    party as desk_party,
    pipelines as desk_pipelines,
    saby_history as desk_saby_history,
    session as desk_session,
    wazzup as desk_wazzup,
    webhooks as desk_webhooks,
    widget as desk_widget,
    workspace as desk_workspace,
)
from app.routers import (
    audit,
    auth,
    clients,
    client_maintenance,
    task_schedules,
    tasks_proxy,
    engineering,
    deals,
    files,
    finance,
    feedback,
    infra,
    knowledge,
    mailings,
    message_rooms,
    messages,
    modules,
    notifications,
    organizations,
    partner_leads,
    platform_entitlements,
    platform_sites,
    products,
    signup,
    sbis_msa,
    speech,
    users,
    yandex,
    workspaces,
)

if settings.mcp_enabled:
    from app.mcp_server import MCP_PATH, McpTransport
    from app.routers import mcp_credentials, mcp_oauth

    mcp_transport = McpTransport()
else:
    mcp_transport = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.validate_production_security()
    if settings.yandex_oauth_token:
        os.environ.setdefault("YANDEX_OAUTH_TOKEN", settings.yandex_oauth_token)
    # Schema lifecycle is Alembic-only (`alembic upgrade head` / scripts/migrations.py).
    # Do not call Base.metadata.create_all() here.
    # Scrub Starter + external-org dogfood entitlements left from pre-isolation bootstrap.
    try:
        from app.database import SessionLocal
        from app.services.identity.offering import ensure_default_signup_offering
        from app.services.platform_sites import ensure_canonical_sites

        async with SessionLocal() as db:
            await ensure_default_signup_offering(db)
            await ensure_canonical_sites(db)
            await db.commit()
    except Exception:
        # Boot must not die if DB is mid-migrate; next signup/create also reconciles.
        logging.getLogger("office.startup").exception("startup seed reconciliation failed")
    import asyncio

    memory_log = logging.getLogger("office.memory")

    def current_rss_mb() -> float:
        try:
            with open("/proc/self/status", encoding="ascii") as status:
                for line in status:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) / 1024
        except (FileNotFoundError, OSError, ValueError):
            return -1
        return -1

    async def memory_monitor() -> None:
        while True:
            live_tasks = sorted(
                task.get_name()
                for task in asyncio.all_tasks()
                if not task.done() and task is not asyncio.current_task()
            )
            memory_log.warning("rss_mb=%.1f live_tasks=%s", current_rss_mb(), ",".join(live_tasks) or "none")
            await asyncio.sleep(60)

    from app.services import maintenance_worker, notify_client, notify_outbox, products_directory_worker

    async with AsyncExitStack() as stack:
        if mcp_transport is not None:
            await stack.enter_async_context(mcp_transport.server.session_manager.run())
        await stack.enter_async_context(notify_client.lifespan())
        from app.desk.services.untaken import run_forever as untaken_forever
        from app.desk.services.event_reminders import run_forever as reminders_forever

        memory = asyncio.create_task(memory_monitor(), name="office-memory-monitor")
        outbox = asyncio.create_task(notify_outbox.run_forever(), name="notify-outbox")
        untaken = asyncio.create_task(untaken_forever(), name="untaken-worker")
        reminders = asyncio.create_task(reminders_forever(), name="event-reminders")
        from app.desk.services.baobab_sync import run_forever as baobab_forever

        baobab = asyncio.create_task(baobab_forever(), name="baobab-sync")
        from app.desk.services.manager_study import run_forever as manager_study_forever

        manager_study = asyncio.create_task(manager_study_forever(), name="manager-study")
        from app.desk.services.saby_history_worker import run_forever as saby_history_forever

        saby_history = (
            asyncio.create_task(saby_history_forever(), name="saby-history") if settings.saby_history_worker_enabled else None
        )
        maintenance = (
            asyncio.create_task(maintenance_worker.run_forever(), name="maintenance")
            if settings.maintenance_worker_enabled
            else None
        )
        products_directory = (
            asyncio.create_task(products_directory_worker.run_forever(), name="products-directory")
            if settings.catalog_directory_url
            else None
        )
        try:
            yield
        finally:
            tasks = [
                task
                for task in (memory, outbox, untaken, reminders, baobab, manager_study, saby_history, maintenance, products_directory)
                if task
            ]
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)



_docs = None if settings.is_production else "/docs"
_redoc = None if settings.is_production else "/redoc"
_openapi = None if settings.is_production else "/openapi.json"

app = FastAPI(
    title="WCB Office",
    version="0.1.0",
    lifespan=lifespan,
    docs_url=_docs,
    redoc_url=_redoc,
    openapi_url=_openapi,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)

app.include_router(auth.router, prefix="/api/v1")
if mcp_transport is not None:
    app.include_router(mcp_credentials.router, prefix="/api/v1")
    app.include_router(mcp_oauth.router)
    app.router.routes.append(Route(MCP_PATH, endpoint=mcp_transport))
app.include_router(signup.router, prefix="/api/v1")
app.include_router(organizations.router, prefix="/api/v1")
app.include_router(organizations.public_router, prefix="/api/v1")
app.include_router(modules.router, prefix="/api/v1")
app.include_router(workspaces.router, prefix="/api/v1")
app.include_router(sbis_msa.router, prefix="/api/v1")
app.include_router(speech.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(deals.router, prefix="/api/v1")
app.include_router(clients.router, prefix="/api/v1")
app.include_router(products.router, prefix="/api/v1")
app.include_router(client_maintenance.router, prefix="/api/v1")
app.include_router(task_schedules.router, prefix="/api/v1")
app.include_router(tasks_proxy.router, prefix="/api/tasks")
app.include_router(engineering.router, prefix="/api/v1")
app.include_router(notifications.router, prefix="/api/v1")
app.include_router(partner_leads.router, prefix="/api/v1")
app.include_router(knowledge.router, prefix="/api/v1")
app.include_router(files.router, prefix="/api/v1")
app.include_router(yandex.router, prefix="/api/v1")
app.include_router(mailings.router, prefix="/api/v1")
app.include_router(mailings.public_router, prefix="/api/v1")
app.include_router(audit.router, prefix="/api/v1")
app.include_router(infra.router, prefix="/api/v1")
app.include_router(messages.router, prefix="/api/v1")
app.include_router(message_rooms.router, prefix="/api/v1")
app.include_router(messages.events_router, prefix="/api/v1")
app.include_router(finance.router, prefix="/api/v1")
app.include_router(feedback.router, prefix="/api/v1")
app.include_router(platform_sites.router, prefix="/api/v1")
app.include_router(platform_entitlements.client_router, prefix="/api/v1")
app.include_router(platform_entitlements.platform_router, prefix="/api/v1")
app.include_router(desk_session.router, prefix="/api/v1")
app.include_router(desk_orgs.router, prefix="/api/v1")
app.include_router(desk_agents.router, prefix="/api/v1")
app.include_router(desk_pipelines.router, prefix="/api/v1")
app.include_router(desk_channels.router, prefix="/api/v1")
app.include_router(desk_demo.router, prefix="/api/v1")
app.include_router(desk_conversations.router, prefix="/api/v1")
app.include_router(desk_handoffs.router, prefix="/api/v1")
app.include_router(desk_knowledge.router, prefix="/api/v1")
app.include_router(desk_followups.router, prefix="/api/v1")
app.include_router(desk_followups_run.router, prefix="/api/v1")
app.include_router(desk_webhooks.router, prefix="/api/v1")
app.include_router(desk_email_inbound.router, prefix="/api/v1")
app.include_router(desk_wazzup.router, prefix="/api/v1")
app.include_router(desk_logs.router, prefix="/api/v1")
app.include_router(desk_widget.router, prefix="/api/v1")
app.include_router(desk_workspace.router, prefix="/api/v1")
app.include_router(desk_desktop_tasks.router, prefix="/api/v1")
app.include_router(desk_crm.router, prefix="/api/v1")
app.include_router(desk_bb.router, prefix="/api/v1")
app.include_router(desk_party.router, prefix="/api/v1")
app.include_router(desk_saby_history.router, prefix="/api/v1")


@app.get("/api/v1/health")
async def health() -> dict:
    return {"ok": True, "service": "office"}


@app.get("/api/v1/maintenance-health")
async def maintenance_health():
    """Monitor the DB heartbeat, not the liveness of an HTTP process alone."""
    from datetime import UTC, datetime, timedelta
    from fastapi.responses import JSONResponse
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import OrgSetting
    from app.services.maintenance_worker import HEARTBEAT
    if not settings.maintenance_worker_enabled:
        return JSONResponse({"ok": False, "status": "disabled"}, status_code=503)
    async with SessionLocal() as db:
        row = (await db.execute(select(OrgSetting).where(OrgSetting.org_id == "platform", OrgSetting.key == HEARTBEAT))).scalar_one_or_none()
        value = row.value if row else {}
    try:
        fresh = datetime.fromisoformat(value["at"]) > datetime.now(UTC) - timedelta(minutes=5)
    except (KeyError, ValueError):
        fresh = False
    ok = fresh and value.get("errors") == 0
    return JSONResponse({"ok": ok}, status_code=200 if ok else 503)


@app.get("/api/v1/.well-known/jwks.json")
async def jwks() -> dict:
    from app.jwks import jwks_document

    return jwks_document()
