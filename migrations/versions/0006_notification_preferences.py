"""Per-user notification preferences.

Revision ID: 0006_notification_prefs
Revises: 0005_files_org_id
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0006_notification_prefs"
down_revision: Union[str, Sequence[str], None] = "0005_files_org_id"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "notification_preferences",
        sa.Column("user_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("org_id", sa.String(length=100), nullable=False),
        sa.Column("prefs", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("user_id", "org_id"),
    )


def downgrade() -> None:
    op.drop_table("notification_preferences")
