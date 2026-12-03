"""Allow editing office chat text messages."""
import sqlalchemy as sa
from alembic import op

revision = "0024_message_edited_at"
down_revision = "0023_saby_client_identity"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("messages", sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_messages_edited_at", "messages", ["edited_at"])


def downgrade():
    op.drop_index("ix_messages_edited_at", table_name="messages")
    op.drop_column("messages", "edited_at")
