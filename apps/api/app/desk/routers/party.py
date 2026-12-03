from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.desk.deps import AuthContext, get_current_auth
from app.desk.services.party_lookup import lookup_party, suggest_party

router = APIRouter(prefix="/desk/party", tags=["party"])


class InnIn(BaseModel):
    inn: str


class SuggestIn(BaseModel):
    query: str = Field(min_length=1, max_length=120)
    limit: int = Field(default=8, ge=1, le=20)


@router.post("/by-inn")
async def party_by_inn(body: InnIn, auth: AuthContext = Depends(get_current_auth)) -> dict:
    del auth
    return await lookup_party(body.inn)


@router.get("/suggest")
async def party_suggest_get(
    q: str = Query(min_length=1, max_length=120),
    limit: int = Query(default=8, ge=1, le=20),
    auth: AuthContext = Depends(get_current_auth),
) -> dict:
    del auth
    return {"items": await suggest_party(q, limit=limit)}


@router.post("/suggest")
async def party_suggest_post(body: SuggestIn, auth: AuthContext = Depends(get_current_auth)) -> dict:
    del auth
    return {"items": await suggest_party(body.query, limit=body.limit)}