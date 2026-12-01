"""hierarchy teams: a kind (WFX or customer) and the customer a team belongs to

Revision ID: 0042
Revises: 0041
Create Date: 2026-12-03 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0042"
down_revision = "0041"
branch_labels = None
depends_on = None


def upgrade() -> None:
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("hierarchy_teams")}
    with op.batch_alter_table("hierarchy_teams") as b:
        if "kind" not in cols:
            b.add_column(sa.Column("kind", sa.String(10), nullable=False, server_default="wfx"))
        if "customer_id" not in cols:
            b.add_column(sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="SET NULL", name="fk_hteam_customer"), nullable=True))
            b.create_index("ix_hierarchy_teams_customer_id", ["customer_id"])


def downgrade() -> None:
    with op.batch_alter_table("hierarchy_teams") as b:
        b.drop_index("ix_hierarchy_teams_customer_id")
        b.drop_column("customer_id")
        b.drop_column("kind")
