"""Scope stored files to an organization.

Revision ID: 0005_files_org_id
Revises: 0004_messages
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0005_files_org_id"
down_revision: Union[str, Sequence[str], None] = "0004_messages"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Every existing blob was uploaded before Tasks files opened to other orgs.
    op.add_column(
        "files",
        sa.Column("org_id", sa.String(length=100), nullable=False, server_default="wcb"),
    )
    op.create_index("ix_files_org_id", "files", ["org_id"])


def downgrade() -> None:
    op.drop_index("ix_files_org_id", table_name="files")
    op.drop_column("files", "org_id")
