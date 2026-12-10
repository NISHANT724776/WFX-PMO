"""Product-wise access: the product groups (a product's Category) whose work a person may change

Revision ID: 0061
Revises: 0060
Create Date: 2026-12-10 12:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0061"
down_revision = "0060"
branch_labels = None
depends_on = None


def upgrade() -> None:
    have = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("users")}
    if "product_groups" not in have:
        with op.batch_alter_table("users") as b:
            b.add_column(sa.Column("product_groups", sa.JSON()))


def downgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.drop_column("product_groups")
