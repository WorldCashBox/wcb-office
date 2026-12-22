from alembic import op
import sqlalchemy as sa

revision = "0041_chatbots"
down_revision = "0040_requests"


def scope():
    return [
        sa.Column("org_id", sa.String(100), primary_key=True),
        sa.Column("site", sa.String(63), primary_key=True),
    ]


def upgrade():
    op.create_table(
        "bot_profiles",
        *scope(),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("welcome", sa.Text(), nullable=False),
        sa.Column("history_enabled", sa.Boolean(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
    )
    op.create_table(
        "bot_turns",
        *scope(),
        sa.Column("external_id", sa.String(36), primary_key=True),
        sa.Column("conversation_id", sa.String(36), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_bot_history",
        "bot_turns",
        ["org_id", "site", "conversation_id", "created_at"],
    )


def downgrade():
    op.drop_table("bot_turns")
    op.drop_table("bot_profiles")
