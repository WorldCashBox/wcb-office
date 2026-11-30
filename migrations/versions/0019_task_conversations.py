"""Associate a single group conversation with each task in an organization."""

import sqlalchemy as sa
from alembic import op

revision = "0019_task_conversations"
down_revision = "0018_engineering"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("conversations", sa.Column("task_card_id", sa.String(255), nullable=True))
    op.create_unique_constraint("uq_conversations_org_task", "conversations", ["org_id", "task_card_id"])


def downgrade():
    op.drop_constraint("uq_conversations_org_task", "conversations", type_="unique")
    op.drop_column("conversations", "task_card_id")
