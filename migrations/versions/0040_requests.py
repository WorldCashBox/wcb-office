"""Organization inbox for all channels."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0040_requests"
down_revision = "0039_product_placements"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "inquiries",
        sa.Column("org_id", sa.String(100), primary_key=True),
        sa.Column("source", sa.String(70), primary_key=True),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("payload", JSONB(), nullable=False),
        sa.Column("external_id", sa.String(36)),
        sa.Column("status", sa.String(12), nullable=False),
        sa.UniqueConstraint("org_id", "source", "external_id", name="uq_inquiry_delivery"),
        sa.CheckConstraint("status IN ('new','working','done','spam')", name="ck_inquiry_status"),
        sa.Column("client_id", sa.String(36)),
        sa.Column("product_id", sa.String(36)),
        sa.Column("task_id", sa.String(100)),
        sa.Column("department", sa.String(32)),
        sa.Column("revision", sa.Integer(), nullable=False),
    )
    op.create_index("ix_inquiry_recent", "inquiries", ["org_id", "created_at", "source", "id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM inquiries)")):
        raise RuntimeError("Export requests and links before downgrade")
    op.drop_table("inquiries")
