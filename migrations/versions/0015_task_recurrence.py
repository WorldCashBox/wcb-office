"""Allow recurring tasks without a client; retain existing schedules and history."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0015_task_recurrence"
down_revision = "0014_maintenance_automation"
branch_labels = None
depends_on = None

def upgrade():
    op.alter_column("client_maintenance_plans", "client_id", existing_type=sa.String(), nullable=True)
    op.add_column("client_maintenance_plans", sa.Column("task_options", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'")))

def downgrade():
    # Refuse a lossy downgrade when unlinked tasks exist; never delete them.
    op.alter_column("client_maintenance_plans", "client_id", existing_type=sa.String(), nullable=False)
    op.drop_column("client_maintenance_plans", "task_options")
