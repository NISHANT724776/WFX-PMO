"""integrations and reports get a start date, so they can be drawn as bars on a Gantt chart

Revision ID: 0040
Revises: 0039
Create Date: 2026-12-02 12:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0040"
down_revision = "0039"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    for table in ("integration_items", "report_items"):
        cols = {c["name"] for c in sa.inspect(bind).get_columns(table)}
        if "start_date" not in cols:
            op.add_column(table, sa.Column("start_date", sa.Date(), nullable=True))


def downgrade() -> None:
    for table in ("integration_items", "report_items"):
        with op.batch_alter_table(table) as b:
            b.drop_column("start_date")
