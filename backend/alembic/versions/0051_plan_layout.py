"""a project's plan layout: built-in columns renamed or hidden for everyone on the project

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-03 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0051"
down_revision = "0050"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "plan_layout" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("projects")}:
        with op.batch_alter_table("projects") as b:
            b.add_column(sa.Column("plan_layout", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("projects") as b:
        b.drop_column("plan_layout")
