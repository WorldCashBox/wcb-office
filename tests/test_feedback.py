"""Feedback input validation and tenant / author boundaries without a live DB."""
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.dialects import postgresql

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/api"))
from app.routers.feedback import FeedbackIn, StatusIn, list_feedback, update_feedback


def test_input_removes_private_url_parts():
    row = FeedbackIn(message="  Comment  ", page_url="https://hub.worldcashbox.ru/pieces/42?token=secret#private")
    assert row.message == "Comment"
    assert row.page_url == "https://hub.worldcashbox.ru/pieces/42"


@pytest.mark.parametrize("patch", [{"message": "  "}, {"message": "x" * 5001}, {"page_url": "javascript:alert(1)"}, {"page_url": "https://name:password@example.com"}, {"screenshot": "data:image/svg+xml;base64,xxx"}, {"screenshot": "data:image/png;base64,aaaa"}])
def test_rejects_invalid_input(patch):
    with pytest.raises(ValidationError):
        FeedbackIn(**({"message": "Comment", "page_url": "https://office.worldcashbox.ru/"} | patch))


@pytest.mark.anyio
@pytest.mark.parametrize("role,own_only", [("viewer", True), ("manager", True), ("admin", False), ("integrator", False)])
async def test_inbox_is_tenant_scoped(role, own_only):
    from unittest.mock import Mock
    db = SimpleNamespace(execute=AsyncMock(return_value=Mock()))
    await list_feedback(limit=30, user=SimpleNamespace(org_id="other-org", id="user-1", role=role), db=db)
    query = db.execute.call_args.args[0].compile(dialect=postgresql.dialect())
    assert "other-org" in query.params.values()
    assert ("user-1" in query.params.values()) is own_only


@pytest.mark.anyio
async def test_regular_user_cannot_change_status():
    db = SimpleNamespace(execute=AsyncMock())
    with pytest.raises(HTTPException) as error:
        await update_feedback("id", StatusIn(status="done"), SimpleNamespace(role="viewer"), db)
    assert error.value.status_code == 403
    db.execute.assert_not_called()


@pytest.mark.anyio
async def test_foreign_comment_is_not_found():
    from unittest.mock import Mock
    result = Mock(); result.scalar_one_or_none.return_value = None
    db = SimpleNamespace(execute=AsyncMock(return_value=result))
    with pytest.raises(HTTPException) as error:
        await update_feedback("foreign-id", StatusIn(status="done"), SimpleNamespace(role="admin", org_id="other-org"), db)
    assert error.value.status_code == 404
    assert "other-org" in db.execute.call_args.args[0].compile().params.values()

@pytest.fixture
def anyio_backend():
    return 'asyncio'
