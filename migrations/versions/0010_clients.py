"""Clients module: clients, contacts, channels, deals, timeline, equipment, custom fields, grants, views.

Revision ID: 0010_clients
Revises: 0009_infra_event_hint
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010_clients"
down_revision: Union[str, Sequence[str], None] = "0009_infra_event_hint"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=False)
NOW = sa.text("now()")


def _id() -> sa.Column:
    return sa.Column("id", UUID, nullable=False)


def _org() -> sa.Column:
    return sa.Column("org_id", sa.String(length=100), nullable=False)


def _created() -> sa.Column:
    return sa.Column("created_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False)


def _deleted() -> sa.Column:
    return sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True)


def upgrade() -> None:
    op.create_table(
        "clients",
        _id(),
        _org(),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("inn", sa.String(length=12), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("owner_id", UUID, nullable=True),
        sa.Column("parent_client_id", UUID, nullable=True),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        sa.Column("custom", postgresql.JSONB(), nullable=False),
        sa.Column("created_by", UUID, nullable=True),
        _created(),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        _deleted(),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["parent_client_id"], ["clients.id"]),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_clients_org_id", "clients", ["org_id"])
    op.create_index("ix_clients_status", "clients", ["status"])
    op.create_index("ix_clients_owner_id", "clients", ["owner_id"])
    op.create_index("ix_clients_org_inn", "clients", ["org_id", "inn"])
    op.create_index(
        "uq_clients_org_source_external",
        "clients",
        ["org_id", "source", "external_id"],
        unique=True,
        postgresql_where=sa.text("external_id IS NOT NULL"),
    )

    op.create_table(
        "client_contacts",
        _id(),
        _org(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("position", sa.String(length=255), nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        _created(),
        _deleted(),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_contacts_org_id", "client_contacts", ["org_id"])
    op.create_index("ix_client_contacts_client_id", "client_contacts", ["client_id"])

    op.create_table(
        "client_contact_channels",
        _id(),
        sa.Column("contact_id", UUID, nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("value", sa.String(length=255), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        sa.ForeignKeyConstraint(["contact_id"], ["client_contacts.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_contact_channels_contact_id", "client_contact_channels", ["contact_id"])

    op.create_table(
        "client_deals",
        _id(),
        _org(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("product", sa.String(length=255), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("amount", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("owner_id", UUID, nullable=True),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        _created(),
        _deleted(),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_deals_org_id", "client_deals", ["org_id"])
    op.create_index("ix_client_deals_client_id", "client_deals", ["client_id"])
    op.create_index("ix_client_deals_status", "client_deals", ["status"])

    op.create_table(
        "client_interactions",
        _id(),
        _org(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("source", sa.String(length=30), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column("author_id", UUID, nullable=True),
        sa.Column("contact_id", UUID, nullable=True),
        sa.Column("channel_id", UUID, nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.ForeignKeyConstraint(["author_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["contact_id"], ["client_contacts.id"]),
        sa.ForeignKeyConstraint(["channel_id"], ["client_contact_channels.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_interactions_org_id", "client_interactions", ["org_id"])
    op.create_index("ix_client_interactions_client_id", "client_interactions", ["client_id"])
    op.create_index("ix_client_interactions_occurred_at", "client_interactions", ["occurred_at"])
    op.create_index(
        "uq_client_interactions_source_external",
        "client_interactions",
        ["org_id", "source", "external_id"],
        unique=True,
        postgresql_where=sa.text("external_id IS NOT NULL"),
    )

    op.create_table(
        "client_equipment",
        _id(),
        _org(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("model", sa.String(length=255), nullable=False),
        sa.Column("serial_number", sa.String(length=100), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("external_id", sa.String(length=255), nullable=True),
        _created(),
        _deleted(),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_equipment_org_id", "client_equipment", ["org_id"])
    op.create_index("ix_client_equipment_client_id", "client_equipment", ["client_id"])
    op.create_index("ix_client_equipment_serial_number", "client_equipment", ["serial_number"])

    op.create_table(
        "client_field_defs",
        _id(),
        _org(),
        sa.Column("key", sa.String(length=50), nullable=False),
        sa.Column("label", sa.String(length=100), nullable=False),
        sa.Column("type", sa.String(length=20), nullable=False),
        sa.Column("section", sa.String(length=100), nullable=False),
        sa.Column("options", postgresql.JSONB(), nullable=False),
        sa.Column("engineer_visible", sa.Boolean(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("org_id", "key", name="uq_client_field_defs_org_key"),
    )
    op.create_index("ix_client_field_defs_org_id", "client_field_defs", ["org_id"])

    op.create_table(
        "client_access_grants",
        _id(),
        _org(),
        sa.Column("client_id", UUID, nullable=False),
        sa.Column("user_id", UUID, nullable=False),
        sa.Column("level", sa.String(length=10), nullable=False),
        sa.Column("granted_by", UUID, nullable=True),
        _created(),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.ForeignKeyConstraint(["granted_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("client_id", "user_id", name="uq_client_access_grant"),
    )
    op.create_index("ix_client_access_grants_org_id", "client_access_grants", ["org_id"])
    op.create_index("ix_client_access_grants_client_id", "client_access_grants", ["client_id"])
    op.create_index("ix_client_access_grants_user_id", "client_access_grants", ["user_id"])

    op.create_table(
        "client_saved_views",
        _id(),
        _org(),
        sa.Column("user_id", UUID, nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("filters", postgresql.JSONB(), nullable=False),
        _created(),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_client_saved_views_org_id", "client_saved_views", ["org_id"])
    op.create_index("ix_client_saved_views_user_id", "client_saved_views", ["user_id"])


def downgrade() -> None:
    for table in (
        "client_saved_views",
        "client_access_grants",
        "client_field_defs",
        "client_equipment",
        "client_interactions",
        "client_deals",
        "client_contact_channels",
        "client_contacts",
        "clients",
    ):
        op.drop_table(table)
