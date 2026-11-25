"""Closed groups and department chats in Office."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import UUID

revision = "0017_message_rooms"
down_revision = "0016_desk"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("files", sa.Column("private_chat", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.create_table(
        "organization_departments",
        sa.Column("id", UUID(as_uuid=False), primary_key=True),
        sa.Column("organization_id", UUID(as_uuid=False), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.UniqueConstraint("organization_id", "name", name="uq_org_departments_name"),
    )
    op.add_column("conversations", sa.Column("title", sa.String(100)))
    op.add_column("conversations", sa.Column("owner_id", UUID(as_uuid=False)))
    op.add_column("conversations", sa.Column("department_id", UUID(as_uuid=False)))
    op.create_foreign_key("fk_conversations_owner", "conversations", "users", ["owner_id"], ["id"])
    op.create_foreign_key(
        "fk_conversations_department", "conversations", "organization_departments", ["department_id"], ["id"]
    )
    op.create_unique_constraint("uq_conversations_department", "conversations", ["department_id"])
    op.add_column("conversation_members", sa.Column("organization_membership_id", UUID(as_uuid=False)))
    op.add_column("conversation_members", sa.Column("joined_at", sa.DateTime(timezone=True)))
    op.create_foreign_key(
        "fk_conversation_members_org_membership", "conversation_members", "organization_memberships",
        ["organization_membership_id"], ["id"],
    )


def downgrade():
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM conversations WHERE kind IN ('group', 'department'))
               OR EXISTS (SELECT 1 FROM files WHERE private_chat) THEN
                RAISE EXCEPTION 'Group and department chat data exists. Downgrade would discard its access rules.';
            END IF;
        END $$;
    """)
    op.drop_constraint("fk_conversation_members_org_membership", "conversation_members", type_="foreignkey")
    op.drop_column("conversation_members", "joined_at")
    op.drop_column("conversation_members", "organization_membership_id")
    op.drop_constraint("uq_conversations_department", "conversations", type_="unique")
    op.drop_constraint("fk_conversations_department", "conversations", type_="foreignkey")
    op.drop_constraint("fk_conversations_owner", "conversations", type_="foreignkey")
    op.drop_column("conversations", "department_id")
    op.drop_column("conversations", "owner_id")
    op.drop_column("conversations", "title")
    op.drop_table("organization_departments")
    op.drop_column("files", "private_chat")
