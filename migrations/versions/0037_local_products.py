"""Allow organization products without a Sites entry."""
import sqlalchemy as sa
from alembic import op

revision = "0037_local_products"
down_revision = "0036_mcp_until_revoked"
branch_labels = None
depends_on = None


def upgrade():
    for column in ("source_site", "source_id"):
        op.alter_column("products", column, nullable=True)
    op.create_check_constraint("ck_products_source_pair", "products",
                               "(source_site IS NULL) = (source_id IS NULL)")
    op.create_index("uq_products_local_code", "products", ["org_id", sa.text("lower(code)")],
                    unique=True, postgresql_where=sa.text("source_site IS NULL AND archived_at IS NULL"))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT 1 FROM products WHERE source_site IS NULL)")):
        raise RuntimeError("Cannot remove support for local products while they exist")
    op.drop_index("uq_products_local_code", table_name="products")
    op.drop_constraint("ck_products_source_pair", "products", type_="check")
    for column in ("source_site", "source_id"):
        op.alter_column("products", column, nullable=False)
