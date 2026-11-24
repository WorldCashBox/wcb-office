from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.desk.deps import AuthContext, get_current_auth
from app.desk.services.party_lookup import lookup_party

router = APIRouter(prefix="/desk/party", tags=["party"])


class InnIn(BaseModel):
    inn: str


@router.post("/by-inn")
async def party_by_inn(body: InnIn, auth: AuthContext = Depends(get_current_auth)) -> dict:
    del auth
    return await lookup_party(body.inn)
