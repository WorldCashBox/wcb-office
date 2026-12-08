"""Engineering jobs: skip_invoice flag for contract clients."""

import sqlalchemy as sa
from alembic import op

revision = "0031_engineering_skip_invoice"
down_revision = "0030_engineering_desk"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "engineering_jobs",
        sa.Column("skip_invoice", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade():
    op.drop_column("engineering_jobs", "skip_invoice")
