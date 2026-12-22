from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0042_bot_policies"
down_revision = "0041_chatbots"


def upgrade():
    op.create_table(
        "bot_policies",
        sa.Column("org_id", sa.String(100), primary_key=True),
        sa.Column("site", sa.String(63), primary_key=True),
        sa.Column("config", JSONB(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
    )


def downgrade():
    op.drop_table("bot_policies")
