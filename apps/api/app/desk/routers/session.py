from fastapi import APIRouter, Depends

from app.desk.deps import AuthContext, get_current_auth

router = APIRouter(prefix="/desk", tags=["desk"])


@router.get("/session")
async def desk_session(auth: AuthContext = Depends(get_current_auth)) -> dict:
    role = auth.membership.role.value if hasattr(auth.membership.role, "value") else str(auth.membership.role)
    return {
        "access_token": "",
        "org_id": auth.org.id,
        "org_slug": auth.org.slug,
        "user_id": auth.user.id,
        "email": auth.user.email,
        "full_name": auth.user.full_name,
        "role": role,
        "department": auth.membership.department,
    }
