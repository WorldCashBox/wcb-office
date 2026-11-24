"""Агенты bb внутри стола: список тех, кто вошёл на этом компьютере, и запуск треда."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.desk.deps import AuthContext, get_current_auth
from app.desk.services.bb import BbError, providers, spawn

router = APIRouter(prefix="/desk/bb", tags=["bb"])


class ThreadIn(BaseModel):
    provider_id: str = Field(min_length=1, max_length=80)
    title: str = Field(default="Задача", max_length=120)
    prompt: str = Field(min_length=1, max_length=20000)


@router.get("/status")
async def bb_status(_: AuthContext = Depends(get_current_auth)) -> dict:
    try:
        rows = await providers()
    except BbError as exc:
        return {"ok": False, "detail": str(exc), "providers": []}
    return {"ok": True, "detail": "", "providers": rows}


@router.get("/providers")
async def bb_providers(_: AuthContext = Depends(get_current_auth)) -> list[dict]:
    try:
        return await providers()
    except BbError:
        return []


@router.post("/threads")
async def bb_thread(body: ThreadIn, _: AuthContext = Depends(get_current_auth)) -> dict:
    try:
        return await spawn(body.provider_id, body.title, body.prompt)
    except BbError as exc:
        raise HTTPException(502, str(exc)) from exc
