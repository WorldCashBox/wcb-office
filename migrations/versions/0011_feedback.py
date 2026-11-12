"""Shared feedback inbox."""
from alembic import op
import sqlalchemy as sa

revision = "0011_feedback"
down_revision = "0010_clients"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("feedback",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("author_id", sa.String(36), nullable=False),
        sa.Column("author_name", sa.String(320), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("page_url", sa.String(2000), nullable=False),
        sa.Column("module", sa.String(80), nullable=False),
        sa.Column("selection", sa.Text(), nullable=False),
        sa.Column("screenshot", sa.Text(), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_feedback_org_id", "feedback", ["org_id"])


def downgrade():
    op.drop_table("feedback")
