"""Server monitoring: events and report snapshots.

Revision ID: 0008_infra_monitoring
Revises: 0007_notification_outbox
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008_infra_monitoring"
down_revision: Union[str, Sequence[str], None] = "0007_notification_outbox"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "infra_events",
        sa.Column("id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("event_id", sa.String(length=100), nullable=False),
        sa.Column("host", sa.String(length=100), nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("key", sa.String(length=120), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("text", sa.Text(), nullable=False, server_default=""),
        sa.Column("event_ts", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("event_id"),
    )
    op.create_index("ix_infra_events_level", "infra_events", ["level"])
    op.create_index("ix_infra_events_key", "infra_events", ["key"])
    op.create_index("ix_infra_events_event_ts", "infra_events", ["event_ts"])
    op.create_index("ix_infra_events_host_ts", "infra_events", ["host", "event_ts"])
    op.create_table(
        "infra_snapshots",
        sa.Column("id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("host", sa.String(length=100), nullable=False),
        sa.Column("worst", sa.String(length=10), nullable=False, server_default="ok"),
        sa.Column("reported_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("report", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_infra_snapshots_host_received", "infra_snapshots", ["host", "received_at"])


def downgrade() -> None:
    op.drop_index("ix_infra_snapshots_host_received", table_name="infra_snapshots")
    op.drop_table("infra_snapshots")
    op.drop_index("ix_infra_events_host_ts", table_name="infra_events")
    op.drop_index("ix_infra_events_event_ts", table_name="infra_events")
    op.drop_index("ix_infra_events_key", table_name="infra_events")
    op.drop_index("ix_infra_events_level", table_name="infra_events")
    op.drop_table("infra_events")
