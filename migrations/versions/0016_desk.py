"""Desk tables in Office Postgres.

Separate from Office users, organizations, conversations and messages.
"""

from alembic import op

revision = "0016_desk"
down_revision = "0015_task_recurrence"
branch_labels = None
depends_on = None


def upgrade():
    from app.desk.models import Base

    Base.metadata.create_all(op.get_bind())


def downgrade():
    from app.desk.models import Base

    Base.metadata.drop_all(op.get_bind())
