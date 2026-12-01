"""Keep stable Desk CRM client identities for safe Saby imports."""

from alembic import op
import sqlalchemy as sa


revision = "0023_saby_client_identity"
down_revision = "0022_message_reply_to"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "desk_crm_clients",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("org_id", sa.String(100), sa.ForeignKey("desk_organizations.id"), nullable=False),
        sa.Column("fields", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("org_id", "id", name="uq_crm_clients_org_id"),
    )
    op.create_index("ix_desk_crm_clients_org_id", "desk_crm_clients", ["org_id"])
    op.create_table(
        "desk_crm_client_sources",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("org_id", sa.String(100), sa.ForeignKey("desk_organizations.id"), nullable=False),
        sa.Column("client_id", sa.String(36), nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("source_id", sa.String(255), nullable=False),
        sa.Column("accepted_fields", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
        sa.UniqueConstraint("org_id", "source", "source_id", name="uq_crm_client_source"),
        sa.ForeignKeyConstraint(
            ["org_id", "client_id"],
            ["desk_crm_clients.org_id", "desk_crm_clients.id"],
        ),
    )
    op.create_index("ix_desk_crm_client_sources_org_id", "desk_crm_client_sources", ["org_id"])
    op.create_index("ix_desk_crm_client_sources_client_id", "desk_crm_client_sources", ["client_id"])


def downgrade() -> None:
    bind = op.get_bind()
    # This migration is the first durable source of identity. Refuse a lossy rollback.
    exists = bind.execute(
        sa.text(
            "SELECT EXISTS (SELECT 1 FROM desk_crm_clients) "
            "OR EXISTS (SELECT 1 FROM desk_crm_client_sources)"
        )
    ).scalar()
    if exists:
        raise RuntimeError("CRM client identity tables contain data")
    op.drop_index("ix_desk_crm_client_sources_client_id", table_name="desk_crm_client_sources")
    op.drop_index("ix_desk_crm_client_sources_org_id", table_name="desk_crm_client_sources")
    op.drop_table("desk_crm_client_sources")
    op.drop_index("ix_desk_crm_clients_org_id", table_name="desk_crm_clients")
    op.drop_table("desk_crm_clients")
