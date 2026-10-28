"""Notification outbox marker: which local rows already reached Notify.

Revision ID: 0007_notification_outbox
Revises: 0006_notification_prefs
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0007_notification_outbox"
down_revision: Union[str, Sequence[str], None] = "0006_notification_prefs"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("notifications", sa.Column("forwarded_at", sa.DateTime(timezone=True), nullable=True))
    # Everything that exists now was copied to Notify by scripts/backfill_notify.py or forwarded live.
    op.execute("UPDATE notifications SET forwarded_at = now()")


def downgrade() -> None:
    op.drop_column("notifications", "forwarded_at")
