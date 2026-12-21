"""Stable mapping between Office products and site cards."""
from alembic import op
import sqlalchemy as sa

revision = "0039_product_placements"
down_revision = "0038_product_details"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "product_placements",
        sa.Column("org_id", sa.String(100), primary_key=True),
        sa.Column("site_key", sa.String(63), primary_key=True),
        sa.Column("product_id", sa.String(36), primary_key=True),
        sa.Column("card_key", sa.String(128), nullable=False),
        sa.Column("entry_id", sa.String(36), nullable=False),
        sa.Column("site_revision", sa.String(36), nullable=False),
        sa.Column("office_revision", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["org_id", "product_id"], ["products.org_id", "products.id"]),
        sa.ForeignKeyConstraint(["org_id", "site_key"], ["platform_sites.org_id", "platform_sites.site_key"]),
        sa.UniqueConstraint("org_id", "site_key", "entry_id", name="uq_placement_entry"),
        sa.UniqueConstraint("org_id", "site_key", "card_key", name="uq_placement_key"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM product_placements)")):
        raise RuntimeError("Detach placements before removing their identities")
    op.drop_table("product_placements")
