"""Introduce the Office product directory and link client equipment."""

import sqlalchemy as sa
from alembic import op

revision = "0025_products"
down_revision = "0024_message_edited_at"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "products",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("org_id", sa.String(100), nullable=False),
        sa.Column("source_site", sa.String(128), nullable=False),
        sa.Column("source_id", sa.String(36), nullable=False),
        sa.Column("source_revision", sa.Integer(), nullable=False),
        sa.Column("code", sa.String(255), nullable=False),
        sa.Column("name", sa.String(300), nullable=False),
        sa.Column("sbis_id", sa.String(128)),
        sa.Column("variant", sa.String(120)),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("org_id", "id", name="uq_products_org_id"),
        sa.UniqueConstraint(
            "org_id", "source_site", "source_id", name="uq_products_source"
        ),
    )
    op.create_index("ix_products_org_name", "products", ["org_id", "name", "id"])
    op.add_column("client_equipment", sa.Column("product_id", sa.String(36)))
    op.create_index(
        "ix_client_equipment_product_id", "client_equipment", ["product_id"]
    )
    op.create_foreign_key(
        "fk_client_equipment_product",
        "client_equipment",
        "products",
        ["org_id", "product_id"],
        ["org_id", "id"],
    )


def downgrade():
    op.drop_constraint(
        "fk_client_equipment_product", "client_equipment", type_="foreignkey"
    )
    op.drop_index("ix_client_equipment_product_id", table_name="client_equipment")
    op.drop_column("client_equipment", "product_id")
    op.drop_table("products")
