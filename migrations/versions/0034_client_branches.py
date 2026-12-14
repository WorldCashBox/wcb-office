"""Client branches and equipment.branch_id.

Revision ID: 0034_client_branches
Revises: 0033_purge_saby_pool_flood
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0034_client_branches"
down_revision = "0034_engineering_description"
branch_labels = None
depends_on = None

UUID = postgresql.UUID(as_uuid=False)
NOW = sa.text("now()")


def upgrade() -> None:
    op.create_table(
        "client_branches",
        sa.Column("id", UUID, nullable=False),
        sa.Column("org_id", sa.String(length=100), nullable=False),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("address", sa.String(length=500), nullable=False, server_default=""),
        sa.Column("phone", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_branches_org_id", "client_branches", ["org_id"])
    op.create_index("ix_client_branches_client_id", "client_branches", ["client_id"])

    op.add_column("client_equipment", sa.Column("branch_id", UUID, nullable=True))
    op.create_foreign_key(
        "fk_client_equipment_branch",
        "client_equipment",
        "client_branches",
        ["branch_id"],
        ["id"],
    )
    op.create_index("ix_client_equipment_branch_id", "client_equipment", ["branch_id"])


def downgrade() -> None:
    op.drop_index("ix_client_equipment_branch_id", table_name="client_equipment")
    op.drop_constraint("fk_client_equipment_branch", "client_equipment", type_="foreignkey")
    op.drop_column("client_equipment", "branch_id")
    op.drop_index("ix_client_branches_client_id", table_name="client_branches")
    op.drop_index("ix_client_branches_org_id", table_name="client_branches")
    op.drop_table("client_branches")