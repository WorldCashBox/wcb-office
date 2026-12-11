"""Engineering jobs: description written before the task enters the pool.

Merges the Saby pool purge with the no-op revision the failed deploy left
on the server, so `alembic upgrade head` has a single head.
"""

import sqlalchemy as sa
from alembic import op

revision = "0034_engineering_description"
down_revision = ("0033_purge_saby_pool_flood", "0033_engineering_description")
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "engineering_jobs",
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
    )


def downgrade():
    op.drop_column("engineering_jobs", "description")
