"""Commercial fields and opt-in SBIS updates for local products."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0038_product_details"
down_revision = "0037_local_products"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("products", sa.Column("price", sa.Numeric(16, 2)))
    op.add_column("products", sa.Column("stock", sa.Numeric(16, 3)))
    op.add_column("products", sa.Column("specifications", JSONB(), nullable=False, server_default="{}"))
    op.add_column("products", sa.Column("exchange_mode", sa.String(16), nullable=False, server_default="off"))
    op.create_check_constraint("ck_products_nonnegative", "products", "price >= 0 AND stock >= 0")
    op.create_index("uq_products_local_sbis", "products", ["org_id", "sbis_id"], unique=True,
                    postgresql_where=sa.text("source_site IS NULL AND archived_at IS NULL"))


def downgrade():
    if op.get_bind().scalar(sa.text("""
        SELECT EXISTS (SELECT 1 FROM products WHERE price IS NOT NULL OR stock IS NOT NULL
                       OR specifications <> '{}'::jsonb OR exchange_mode <> 'off')
    """)):
        raise RuntimeError("Product details must be preserved before downgrade")
    op.drop_index("uq_products_local_sbis", table_name="products")
    op.drop_constraint("ck_products_nonnegative", "products", type_="check")
    for column in ("price", "stock", "specifications", "exchange_mode"):
        op.drop_column("products", column)
