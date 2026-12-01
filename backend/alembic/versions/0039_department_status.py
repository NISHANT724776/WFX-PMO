"""departments get a status like the other masters (so a department can be a draft)

Revision ID: 0039
Revises: 0038
Create Date: 2026-12-02 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0039"
down_revision = "0038"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in sa.inspect(bind).get_columns("departments")}
    if "status" not in cols:
        op.add_column("departments", sa.Column("status", sa.String(10), nullable=False, server_default="ACTIVE"))
        bind.execute(sa.text("UPDATE departments SET status = CASE WHEN is_active THEN 'ACTIVE' ELSE 'INACTIVE' END"))


def downgrade() -> None:
    with op.batch_alter_table("departments") as b:
        b.drop_column("status")
