"""Scope direct conversations to their owning organization."""

from alembic import op

revision = "0012_messages_org_scope"
down_revision = "0011_feedback"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("conversations_direct_key_key", "conversations", type_="unique")
    op.create_unique_constraint("uq_conversations_org_direct", "conversations", ["org_id", "direct_key"])


def downgrade() -> None:
    # Fails safely if pairs now have chats in multiple organizations; never merge histories.
    op.create_unique_constraint("conversations_direct_key_key", "conversations", ["direct_key"])
    op.drop_constraint("uq_conversations_org_direct", "conversations", type_="unique")
