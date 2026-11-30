"""Engineering department overlay. Does not touch task boards."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = "0018_engineering"
down_revision = "0017_message_rooms"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "engineering_skills",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False, index=True),
        sa.Column("user_id", UUID(as_uuid=False), sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("skill", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("org_id", "user_id", "skill", name="uq_engineering_skill"),
    )
    op.create_table(
        "engineering_checklists",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False, index=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("client_in_office", sa.Boolean(), nullable=True),
        sa.Column("items", JSONB, nullable=False, server_default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        "engineering_jobs",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False, index=True),
        sa.Column("card_id", sa.String(64), nullable=False),
        sa.Column("title", sa.String(300), nullable=False, server_default=""),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("client_in_office", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(20), nullable=False, server_default="pool"),
        sa.Column("assignee_id", UUID(as_uuid=False), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("waiting_comment", sa.Text(), nullable=False, server_default=""),
        sa.Column("waiting_since", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completion_comment", sa.Text(), nullable=False, server_default=""),
        sa.Column("recommendations", sa.Text(), nullable=False, server_default=""),
        sa.Column("amount", sa.Float(), nullable=False, server_default="0"),
        sa.Column("kpi", sa.Float(), nullable=False, server_default="0"),
        sa.Column("checklist", JSONB, nullable=False, server_default="[]"),
        sa.Column("time_reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("org_id", "card_id", name="uq_engineering_job_card"),
    )
    op.create_table(
        "engineering_fns",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("detail", sa.String(200), nullable=False, server_default=""),
        sa.Column("checked_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.UniqueConstraint("org_id", name="uq_engineering_fns_org"),
    )


def downgrade():
    op.drop_table("engineering_fns")
    op.drop_table("engineering_jobs")
    op.drop_table("engineering_checklists")
    op.drop_table("engineering_skills")
