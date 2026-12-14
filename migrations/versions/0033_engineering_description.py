"""No-op revision left on the server by the failed deploy.

The installer copies a release with rsync and does not delete files that
disappeared from git. This revision was already unpacked into
/opt/wcb-office, so removing it here would leave a second Alembic head.
The description column is added in 0034, which merges this step with the
Saby pool purge.
"""

revision = "0033_engineering_description"
down_revision = "0032_engineering_source_at"
branch_labels = None
depends_on = None


def upgrade():
    pass


def downgrade():
    pass
