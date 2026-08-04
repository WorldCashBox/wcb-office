from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import auth, knowledge, modules

app = FastAPI(title="WCB Office", version="0.1.0")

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


@app.get("/api/v1/health")
async def health() -> dict:
    return {"ok": True, "service": "office"}
