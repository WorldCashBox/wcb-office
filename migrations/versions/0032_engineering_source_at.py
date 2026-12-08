"""Engineering jobs: source_at (document date from Saby)."""

import sqlalchemy as sa
from alembic import op

revision = "0032_engineering_source_at"
down_revision = "0031_engineering_skip_invoice"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "engineering_jobs",
        sa.Column("source_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade():
    op.drop_column("engineering_jobs", "source_at")
