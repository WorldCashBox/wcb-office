"""Store the primary product image URL in the Office directory."""

import sqlalchemy as sa
from alembic import op

# Keep the original filename so the additive Office installer overwrites the failed release.
revision = "0028_product_image_url"
down_revision = "0027_mcp_oauth"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("products", sa.Column("image_url", sa.String(2048), nullable=True))


def downgrade():
    op.drop_column("products", "image_url")
