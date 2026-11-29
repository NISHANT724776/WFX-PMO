"""who each team member reports to (the hierarchy tree)

Revision ID: 0028
Revises: 0027
Create Date: 2026-12-08 09:00:00.000000

One nullable column. Rollback: `alembic downgrade 0027`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0028"
down_revision = "0027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("hierarchy_team_members") as b:
        b.add_column(sa.Column("reports_to_user_id", sa.Uuid(), nullable=True))
        b.create_foreign_key("fk_htm_reports_to", "users", ["reports_to_user_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
    with op.batch_alter_table("hierarchy_team_members") as b:
        b.drop_constraint("fk_htm_reports_to", type_="foreignkey")
        b.drop_column("reports_to_user_id")
