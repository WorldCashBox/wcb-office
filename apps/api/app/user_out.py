"""Serialize User → UserOut with org module gates applied."""

from __future__ import annotations

from app.models import User
from app.schemas import UserOut
from app.tenant_gates import modules_for_org


def user_out(user: User) -> UserOut:
    out = UserOut.model_validate(user)
    out.modules = modules_for_org(out.modules, org_id=out.org_id)
    return out
