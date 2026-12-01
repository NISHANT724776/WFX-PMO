"""customers pick a WFX team and a customer team from the Hierarchy master

Revision ID: 0044
Revises: 0043
Create Date: 2026-12-03 15:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0044"
down_revision = "0043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("customers")}
    with op.batch_alter_table("customers") as b:
        if "wfx_team_id" not in cols:
            b.add_column(sa.Column("wfx_team_id", sa.Uuid(), sa.ForeignKey("hierarchy_teams.id", ondelete="SET NULL", name="fk_customer_wfx_team"), nullable=True))
        if "customer_team_id" not in cols:
            b.add_column(sa.Column("customer_team_id", sa.Uuid(), sa.ForeignKey("hierarchy_teams.id", ondelete="SET NULL", name="fk_customer_customer_team"), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("customers") as b:
        b.drop_column("customer_team_id")
        b.drop_column("wfx_team_id")
