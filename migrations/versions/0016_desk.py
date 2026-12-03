"""Desk tables in Office Postgres.

Separate from Office users, organizations, conversations and messages.
"""

from alembic import op

revision = "0016_desk"
down_revision = "0015_task_recurrence"
branch_labels = None
depends_on = None

# 0023 owns the later CRM identity tables. Keep this revision scoped to the
# original Desk tables so a fresh database can run both migrations in order.
DESK_TABLES = (
    "desk_organizations",
    "desk_users",
    "desk_memberships",
    "desk_agents",
    "desk_pipelines",
    "desk_stages",
    "desk_leads",
    "desk_channels",
    "desk_conversations",
    "desk_messages",
    "desk_knowledge_sources",
    "desk_knowledge_chunks",
    "desk_followups",
    "desk_handoffs",
    "desk_agent_run_logs",
    "desk_desktop_tasks",
    "desk_desktop_task_steps",
    "desk_crm_records",
    "desk_threads",
)


def upgrade():
    from app.desk.models import Base

    Base.metadata.create_all(op.get_bind(), tables=[Base.metadata.tables[name] for name in DESK_TABLES])


def downgrade():
    from app.desk.models import Base

    Base.metadata.drop_all(op.get_bind(), tables=[Base.metadata.tables[name] for name in DESK_TABLES])
