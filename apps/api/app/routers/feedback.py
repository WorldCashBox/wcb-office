"""Shared, tenant-scoped Office feedback inbox."""
import base64
import binascii
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies import get_current_user, require_org_slug
from app.models import Feedback, User
from app.roles import is_admin_user_role

router = APIRouter(prefix="/feedback", tags=["feedback"])


class FeedbackIn(BaseModel):
    message: str = Field(min_length=1, max_length=5000)
    page_url: str = Field(max_length=2000)
    module: str = Field(default="office", max_length=80)
    selection: str = Field(default="", max_length=2000)
    screenshot: str | None = Field(default=None, max_length=2_800_000)

    @field_validator("message")
    @classmethod
    def nonempty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Comment is empty")
        return value.strip()

    @field_validator("page_url")
    @classmethod
    def clean_url(cls, value: str) -> str:
        url = urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password:
            raise ValueError("Invalid page URL")
        # Query strings / fragments may contain private search terms or tokens.
        return urlunsplit((url.scheme, url.netloc, url.path, "", ""))

    @field_validator("screenshot")
    @classmethod
    def image_only(cls, value: str | None) -> str | None:
        if value is None:
            return value
        prefix = "data:image/png;base64,"
        if not value.startswith(prefix):
            raise ValueError("PNG required")
        try:
            raw = base64.b64decode(value[len(prefix):], validate=True)
        except (ValueError, binascii.Error):
            raise ValueError("Invalid image") from None
        if len(raw) > 2_000_000 or not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Invalid or oversized image")
        return value


class FeedbackOut(BaseModel):
    id: str
    message: str
    page_url: str
    module: str
    selection: str
    author_id: str
    author_name: str
    status: str
    created_at: datetime
    screenshot: str | None

    model_config = {"from_attributes": True}


@router.post("", response_model=FeedbackOut, status_code=201)
async def create_feedback(data: FeedbackIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    row = Feedback(**data.model_dump(), org_id=require_org_slug(user), author_id=str(user.id), author_name=user.email)
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row


@router.get("", response_model=list[FeedbackOut])
async def list_feedback(limit: int = Query(30, ge=1, le=100), user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    query = select(Feedback).where(Feedback.org_id == require_org_slug(user))
    if not is_admin_user_role(user.role):
        query = query.where(Feedback.author_id == str(user.id))
    return (await db.execute(query.order_by(Feedback.created_at.desc()).limit(limit))).scalars().all()


class StatusIn(BaseModel):
    status: Literal["new", "reviewing", "done"]


@router.patch("/{feedback_id}", response_model=FeedbackOut)
async def update_feedback(feedback_id: str, data: StatusIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not is_admin_user_role(user.role):
        raise HTTPException(403, "Admin required")
    row = (await db.execute(select(Feedback).where(Feedback.id == feedback_id, Feedback.org_id == require_org_slug(user)))).scalar_one_or_none()
    if row is None:
        raise HTTPException(404, "Feedback not found")
    row.status = data.status
    await db.commit()
    await db.refresh(row)
    return row
