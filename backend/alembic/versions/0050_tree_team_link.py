"""a box of the project tree can stand for a team of the Hierarchy master

Revision ID: 0050
Revises: 0049
Create Date: 2026-12-02 18:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0050"
down_revision = "0049"
branch_labels = None
depends_on = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("project_org_nodes")}
    if "hierarchy_team_id" not in cols:
        with op.batch_alter_table("project_org_nodes") as b:
            b.add_column(sa.Column("hierarchy_team_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_org_nodes") as b:
        b.drop_column("hierarchy_team_id")
