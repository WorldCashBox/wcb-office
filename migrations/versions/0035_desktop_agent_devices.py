"""Desktop agent pairing devices and codes.

Revision ID: 0035_desktop_agent_devices
Revises: 0034_client_branches
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0035_desktop_agent_devices"
down_revision = "0034_client_branches"
branch_labels = None
depends_on = None

NOW = sa.text("now()")


def upgrade() -> None:
    op.create_table(
        "desk_desktop_agent_devices",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("org_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("machine_id", sa.String(length=120), nullable=False),
        sa.Column("label", sa.String(length=255), server_default="", nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["desk_organizations.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["desk_users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("org_id", "user_id", "machine_id", name="uq_desktop_agent_device"),
    )
    op.create_index("ix_desk_desktop_agent_devices_org_id", "desk_desktop_agent_devices", ["org_id"])
    op.create_index("ix_desk_desktop_agent_devices_user_id", "desk_desktop_agent_devices", ["user_id"])
    op.create_index("ix_desk_desktop_agent_devices_machine_id", "desk_desktop_agent_devices", ["machine_id"])

    op.create_table(
        "desk_desktop_agent_pairing_codes",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("org_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("code", sa.String(length=16), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("bound_machine_id", sa.String(length=120), server_default="", nullable=False),
        sa.ForeignKeyConstraint(["org_id"], ["desk_organizations.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["desk_users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("code"),
    )
    op.create_index(
        "ix_desk_desktop_agent_pairing_codes_org_id",
        "desk_desktop_agent_pairing_codes",
        ["org_id"],
    )
    op.create_index(
        "ix_desk_desktop_agent_pairing_codes_user_id",
        "desk_desktop_agent_pairing_codes",
        ["user_id"],
    )
    op.create_index(
        "ix_desk_desktop_agent_pairing_codes_code",
        "desk_desktop_agent_pairing_codes",
        ["code"],
    )
    op.create_index(
        "ix_desk_desktop_agent_pairing_codes_expires_at",
        "desk_desktop_agent_pairing_codes",
        ["expires_at"],
    )


def downgrade() -> None:
    op.drop_table("desk_desktop_agent_pairing_codes")
    op.drop_table("desk_desktop_agent_devices")