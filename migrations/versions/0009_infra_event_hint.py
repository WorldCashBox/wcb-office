"""Infra events: human server name and "what to do" hint.

Revision ID: 0009_infra_event_hint
Revises: 0008_infra_monitoring
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0009_infra_event_hint"
down_revision: Union[str, Sequence[str], None] = "0008_infra_monitoring"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("infra_events", sa.Column("host_label", sa.String(length=200), nullable=True))
    op.add_column("infra_events", sa.Column("hint", sa.String(length=500), nullable=True))


def downgrade() -> None:
    op.drop_column("infra_events", "hint")
    op.drop_column("infra_events", "host_label")
