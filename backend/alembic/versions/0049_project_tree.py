"""the project's own tree: boxes that belong to no team (the project is the root), each with an optional colour

Revision ID: 0049
Revises: 0048
Create Date: 2026-12-02 16:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0049"
down_revision = "0048"
branch_labels = None
depends_on = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("project_org_nodes")}
    with op.batch_alter_table("project_org_nodes") as b:
        b.alter_column("team_id", existing_type=sa.Uuid(), nullable=True)
        if "color" not in cols:
            b.add_column(sa.Column("color", sa.String(20), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("project_org_nodes") as b:
        b.drop_column("color")
