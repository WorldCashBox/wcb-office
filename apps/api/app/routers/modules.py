from fastapi import APIRouter, Depends

from app.dependencies import get_current_user
from app.models import User
from app.schemas import ModuleOut
from app.services.modules import modules_for_user

router = APIRouter(prefix="/modules", tags=["modules"])


@router.get("", response_model=list[ModuleOut])
async def list_modules(user: User = Depends(get_current_user)) -> list[ModuleOut]:
    return modules_for_user(
        user.modules if isinstance(user.modules, list) else None,
        org_id=user.org_id,
    )
