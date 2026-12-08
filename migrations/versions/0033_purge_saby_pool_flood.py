"""Purge engineering pool flood from first Saby history sync.

Deletes only untouched pool jobs linked to a Saby realization (saby_id set).
Active / done / assigned jobs are kept.
"""

import sqlalchemy as sa
from alembic import op

revision = "0033_purge_saby_pool_flood"
down_revision = "0032_engineering_source_at"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(
        sa.text(
            """
            DELETE FROM engineering_jobs
            WHERE saby_id IS NOT NULL
              AND status = 'pool'
              AND assignee_id IS NULL
            """
        )
    )


def downgrade():
    # Irreversible data cleanup.
    pass
