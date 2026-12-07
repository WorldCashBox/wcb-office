"""Engineering desk: nested jobs, comments, spec lines, card fields."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0030_engineering_desk"
down_revision = "0029_engineering_saby"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("engineering_jobs", sa.Column("parent_job_id", UUID(as_uuid=False), nullable=True))
    op.add_column(
        "engineering_jobs",
        sa.Column("priority", sa.String(16), nullable=False, server_default="normal"),
    )
    op.add_column(
        "engineering_jobs",
        sa.Column("object_name", sa.String(300), nullable=False, server_default=""),
    )
    op.add_column(
        "engineering_jobs",
        sa.Column("address", sa.String(500), nullable=False, server_default=""),
    )
    op.add_column(
        "engineering_jobs",
        sa.Column("client_name", sa.String(300), nullable=False, server_default=""),
    )
    op.create_foreign_key(
        "fk_engineering_jobs_parent",
        "engineering_jobs",
        "engineering_jobs",
        ["parent_job_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_engineering_jobs_parent_job_id", "engineering_jobs", ["parent_job_id"])

    op.create_table(
        "engineering_comments",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False, index=True),
        sa.Column(
            "job_id",
            UUID(as_uuid=False),
            sa.ForeignKey("engineering_jobs.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("user_id", UUID(as_uuid=False), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("body", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        "engineering_spec_lines",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False, index=True),
        sa.Column(
            "job_id",
            UUID(as_uuid=False),
            sa.ForeignKey("engineering_jobs.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("name", sa.String(300), nullable=False, server_default=""),
        sa.Column("unit", sa.String(40), nullable=False, server_default="шт"),
        sa.Column("qty", sa.Float(), nullable=False, server_default="1"),
        sa.Column("note", sa.String(500), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade():
    op.drop_table("engineering_spec_lines")
    op.drop_table("engineering_comments")
    op.drop_index("ix_engineering_jobs_parent_job_id", table_name="engineering_jobs")
    op.drop_constraint("fk_engineering_jobs_parent", "engineering_jobs", type_="foreignkey")
    op.drop_column("engineering_jobs", "client_name")
    op.drop_column("engineering_jobs", "address")
    op.drop_column("engineering_jobs", "object_name")
    op.drop_column("engineering_jobs", "priority")
    op.drop_column("engineering_jobs", "parent_job_id")
