import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import auth, knowledge, modules, yandex


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.yandex_oauth_token:
        os.environ.setdefault("YANDEX_OAUTH_TOKEN", settings.yandex_oauth_token)
    yield


app = FastAPI(title="WCB Office", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/v1")
app.include_router(modules.router, prefix="/api/v1")
app.include_router(knowledge.router, prefix="/api/v1")
app.include_router(yandex.router, prefix="/api/v1")


@app.get("/api/v1/health")
async def health() -> dict:
    return {"ok": True, "service": "office"}
