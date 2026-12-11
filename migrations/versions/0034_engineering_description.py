"""Engineering jobs: description written before the task enters the pool."""

import sqlalchemy as sa
from alembic import op

revision = "0034_engineering_description"
down_revision = "0033_purge_saby_pool_flood"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "engineering_jobs",
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
    )


def downgrade():
    op.drop_column("engineering_jobs", "description")
