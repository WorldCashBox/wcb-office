"""Engineering: Saby realization link + skill accreditation."""

import sqlalchemy as sa
from alembic import op

revision = "0029_engineering_saby"
down_revision = "0028_product_image_url"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "engineering_skills",
        sa.Column("accredited", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column("engineering_jobs", sa.Column("saby_id", sa.String(80), nullable=True))
    op.add_column("engineering_jobs", sa.Column("saby_inn", sa.String(12), nullable=False, server_default=""))
    op.add_column("engineering_jobs", sa.Column("saby_title", sa.String(300), nullable=False, server_default=""))
    op.add_column("engineering_jobs", sa.Column("client_id", sa.String(36), nullable=True))
    op.add_column("engineering_jobs", sa.Column("delivery_note", sa.String(300), nullable=False, server_default=""))
    # Partial unique: many manual jobs keep saby_id NULL.
    op.create_index(
        "uq_engineering_job_saby",
        "engineering_jobs",
        ["org_id", "saby_id"],
        unique=True,
        postgresql_where=sa.text("saby_id IS NOT NULL"),
    )


def downgrade():
    op.drop_index("uq_engineering_job_saby", table_name="engineering_jobs")
    op.drop_column("engineering_jobs", "delivery_note")
    op.drop_column("engineering_jobs", "client_id")
    op.drop_column("engineering_jobs", "saby_title")
    op.drop_column("engineering_jobs", "saby_inn")
    op.drop_column("engineering_jobs", "saby_id")
    op.drop_column("engineering_skills", "accredited")
