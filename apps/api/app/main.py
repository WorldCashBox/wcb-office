import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import (
    audit,
    auth,
    clients,
    client_maintenance,
    deals,
    files,
    finance,
    feedback,
    infra,
    knowledge,
    mailings,
    messages,
    modules,
    notifications,
    organizations,
    partner_leads,
    platform_entitlements,
    platform_sites,
    signup,
    sbis_msa,
    speech,
    users,
    yandex,
    workspaces,
)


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

        async with SessionLocal() as db:
            await ensure_default_signup_offering(db)
            await db.commit()
    except Exception:
        # Boot must not die if DB is mid-migrate; next signup/create also reconciles.
        import logging

        logging.getLogger("office.startup").exception("signup offering scrub failed")
    import asyncio

    from app.services import notify_outbox

    outbox = asyncio.create_task(notify_outbox.run_forever())
    yield
    outbox.cancel()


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
app.include_router(client_maintenance.router, prefix="/api/v1")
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
app.include_router(messages.events_router, prefix="/api/v1")
app.include_router(finance.router, prefix="/api/v1")
app.include_router(feedback.router, prefix="/api/v1")
app.include_router(platform_sites.router, prefix="/api/v1")
app.include_router(platform_entitlements.client_router, prefix="/api/v1")
app.include_router(platform_entitlements.platform_router, prefix="/api/v1")


@app.get("/api/v1/health")
async def health() -> dict:
    return {"ok": True, "service": "office"}


@app.get("/api/v1/.well-known/jwks.json")
async def jwks() -> dict:
    from app.jwks import jwks_document

    return jwks_document()
