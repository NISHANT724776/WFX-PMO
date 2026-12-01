"""a project's own plan columns, and their values on each task

Revision ID: 0045
Revises: 0044
Create Date: 2026-12-04 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0045"
down_revision = "0044"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    if "plan_columns" not in {c["name"] for c in insp.get_columns("projects")}:
        with op.batch_alter_table("projects") as b:
            b.add_column(sa.Column("plan_columns", sa.JSON(), nullable=True))
    if "extra" not in {c["name"] for c in insp.get_columns("work_items")}:
        with op.batch_alter_table("work_items") as b:
            b.add_column(sa.Column("extra", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("work_items") as b:
        b.drop_column("extra")
    with op.batch_alter_table("projects") as b:
        b.drop_column("plan_columns")
