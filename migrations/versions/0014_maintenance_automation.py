"""Opt-in task generation and durable per-occurrence delivery."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "0014_maintenance_automation"
down_revision = "0013_client_maintenance"
branch_labels = depends_on = None


def upgrade():
    op.add_column("client_maintenance_plans", sa.Column("auto_tasks", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("client_maintenance_plans", sa.Column("department", sa.String(30)))
    op.add_column("client_maintenance_plans", sa.Column("automation_error", sa.String(300)))
    op.add_column("client_maintenance_plans", sa.Column("automation_by", pg.UUID(as_uuid=False), sa.ForeignKey("users.id", name="fk_maintenance_automation_by")))
    op.create_table("client_maintenance_issues",
        sa.Column("id", pg.UUID(as_uuid=False), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("plan_id", pg.UUID(as_uuid=False), sa.ForeignKey("client_maintenance_plans.id"), nullable=False),
        sa.Column("scheduled_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("payload", pg.JSONB(), nullable=False),
        sa.Column("snapshot", pg.JSONB(), nullable=False),
        sa.Column("task_id", sa.String(100)), sa.Column("task_state", sa.String(30)),
        sa.Column("error", sa.String(300)), sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("notices", pg.JSONB(), nullable=False), sa.Column("checked_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("plan_id", "scheduled_date", name="uq_maintenance_issue_date"))
    for col in ("org_id", "plan_id"):
        op.create_index(f"ix_client_maintenance_issues_{col}", "client_maintenance_issues", [col])


def downgrade():
    op.drop_table("client_maintenance_issues")
    op.drop_column("client_maintenance_plans", "automation_by")
    op.drop_column("client_maintenance_plans", "automation_error")
    op.drop_column("client_maintenance_plans", "department")
    op.drop_column("client_maintenance_plans", "auto_tasks")
