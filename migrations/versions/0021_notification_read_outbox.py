"""Durable delivery of chat read receipts to Notify."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from alembic import op

revision = "0021_notification_read_outbox"
down_revision = "0020_message_reads"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("notification_read_outbox",
        sa.Column("org_id", sa.String(100), primary_key=True),
        sa.Column("user_id", UUID(as_uuid=False), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("key", sa.String(500), primary_key=True),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))


def downgrade():
    op.drop_table("notification_read_outbox")
