"""Allow employees to explicitly grant access until revocation."""

import sqlalchemy as sa
from alembic import op

revision = "0036_mcp_until_revoked"
down_revision = "0035_desktop_agent_devices"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("mcp_oauth_requests", sa.Column(
        "until_revoked", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))
    op.alter_column("mcp_credentials", "expires_at", nullable=True)


def downgrade():
    # Never leave permanent credentials active on a version without this option.
    op.execute("UPDATE mcp_credentials SET expires_at = now() WHERE expires_at IS NULL")
    op.alter_column("mcp_credentials", "expires_at", nullable=False)
    op.drop_column("mcp_oauth_requests", "until_revoked")
