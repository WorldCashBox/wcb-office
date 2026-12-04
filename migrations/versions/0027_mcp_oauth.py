"""Store MCP OAuth clients and short-lived authorization requests."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0027_mcp_oauth"
down_revision = "0026_mcp_credentials"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "mcp_oauth_clients",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("redirect_uris", postgresql.JSONB(), nullable=False),
    )
    op.create_table(
        "mcp_oauth_requests",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("client_id", postgresql.UUID(as_uuid=False),
                  sa.ForeignKey("mcp_oauth_clients.id", ondelete="CASCADE"), nullable=False),
        sa.Column("redirect_uri", sa.String(2048), nullable=False),
        sa.Column("state", sa.String(1024)),
        sa.Column("challenge", sa.String(43), nullable=False),
        sa.Column("requested_scopes", postgresql.JSONB(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("code_hash", sa.String(64), unique=True),
        sa.Column("membership_id", postgresql.UUID(as_uuid=False),
                  sa.ForeignKey("organization_memberships.id", ondelete="CASCADE")),
        sa.Column("granted_scopes", postgresql.JSONB()),
    )
    op.create_index("ix_mcp_oauth_requests_expires_at", "mcp_oauth_requests", ["expires_at"])


def downgrade():
    op.drop_table("mcp_oauth_requests")
    op.drop_table("mcp_oauth_clients")
