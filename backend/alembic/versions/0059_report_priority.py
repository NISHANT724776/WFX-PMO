"""Report priority (the allocation sheet's column) on the customer and per customer department

Revision ID: 0059
Revises: 0058
Create Date: 2026-12-09 18:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0059"
down_revision = "0058"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    for table in ("customers", "customer_departments"):
        if "report_priority" not in {c["name"] for c in insp.get_columns(table)}:
            with op.batch_alter_table(table) as b:
                b.add_column(sa.Column("report_priority", sa.String(12)))


def downgrade() -> None:
    for table in ("customer_departments", "customers"):
        with op.batch_alter_table(table) as b:
            b.drop_column("report_priority")
