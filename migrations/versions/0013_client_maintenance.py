"""Manual client maintenance schedules and immutable completion history."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "0013_client_maintenance"
down_revision = "0012_messages_org_scope"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "client_maintenance_plans",
        sa.Column("id", pg.UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("client_id", pg.UUID(as_uuid=False), sa.ForeignKey("clients.id"), nullable=False),
        sa.Column("equipment_id", pg.UUID(as_uuid=False), sa.ForeignKey("client_equipment.id")),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("next_date", sa.Date(), nullable=False),
        sa.Column("interval_months", sa.Integer(), nullable=False),
        sa.Column("anchor_day", sa.Integer(), nullable=False),
        sa.Column("prepare_days", sa.Integer(), nullable=False),
        sa.Column("responsible_id", pg.UUID(as_uuid=False), sa.ForeignKey("users.id")),
        sa.Column("checklist", pg.JSONB(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_by", pg.UUID(as_uuid=False), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    for column in ("org_id", "client_id", "next_date"):
        op.create_index(f"ix_client_maintenance_plans_{column}", "client_maintenance_plans", [column])
    op.create_table(
        "client_maintenance_completions",
        sa.Column("id", pg.UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("plan_id", pg.UUID(as_uuid=False), sa.ForeignKey("client_maintenance_plans.id"), nullable=False),
        sa.Column("scheduled_date", sa.Date(), nullable=False),
        sa.Column("completed_date", sa.Date(), nullable=False),
        sa.Column("recorded_by", pg.UUID(as_uuid=False), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("snapshot", pg.JSONB(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("plan_id", "scheduled_date", name="uq_maintenance_completion_date"),
    )
    for column in ("org_id", "plan_id"):
        op.create_index(f"ix_client_maintenance_completions_{column}", "client_maintenance_completions", [column])


def downgrade():
    op.drop_table("client_maintenance_completions")
    op.drop_table("client_maintenance_plans")
