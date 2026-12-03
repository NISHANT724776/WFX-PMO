"""a Hierarchy master team drawn as a tree: the boxes are kept, and the levels are rebuilt from them

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-03 12:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0052"
down_revision = "0051"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if "tree" not in {c["name"] for c in sa.inspect(op.get_bind()).get_columns("hierarchy_teams")}:
        with op.batch_alter_table("hierarchy_teams") as b:
            b.add_column(sa.Column("tree", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("hierarchy_teams") as b:
        b.drop_column("tree")
