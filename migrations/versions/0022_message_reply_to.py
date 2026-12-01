"""Reply-to for office chat messages."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from alembic import op

revision = "0022_message_reply_to"
down_revision = "0021_notification_read_outbox"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "messages",
        sa.Column("reply_to_id", UUID(as_uuid=False), sa.ForeignKey("messages.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_messages_reply_to_id", "messages", ["reply_to_id"])


def downgrade():
    op.drop_index("ix_messages_reply_to_id", table_name="messages")
    op.drop_column("messages", "reply_to_id")
