import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import (
    audit,
    auth,
    files,
    finance,
    knowledge,
    mailings,
    modules,
    notifications,
    partner_leads,
    platform_sites,
    users,
    yandex,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.validate_production_security()
    if settings.yandex_oauth_token:
        os.environ.setdefault("YANDEX_OAUTH_TOKEN", settings.yandex_oauth_token)
    # Ensure new tables (e.g. project_board_links) exist without full seed.
    from app.database import engine
    from app.models import Base

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield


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
app.include_router(modules.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(notifications.router, prefix="/api/v1")
app.include_router(partner_leads.router, prefix="/api/v1")
app.include_router(knowledge.router, prefix="/api/v1")
app.include_router(files.router, prefix="/api/v1")
app.include_router(yandex.router, prefix="/api/v1")
app.include_router(mailings.router, prefix="/api/v1")
app.include_router(mailings.public_router, prefix="/api/v1")
app.include_router(audit.router, prefix="/api/v1")
app.include_router(finance.router, prefix="/api/v1")
app.include_router(platform_sites.router, prefix="/api/v1")


@app.get("/api/v1/health")
async def health() -> dict:
    return {"ok": True, "service": "office"}
