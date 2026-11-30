"""Individual message receipts for notifications read outside the chat."""
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from alembic import op

revision = "0020_message_reads"
down_revision = "0019_task_conversations"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "message_reads",
        sa.Column("message_id", UUID(as_uuid=False), sa.ForeignKey("messages.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", UUID(as_uuid=False), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade():
    op.drop_table("message_reads")
