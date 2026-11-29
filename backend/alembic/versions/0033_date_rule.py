"""project date rule

Revision ID: 0033
Revises: 0032
Create Date: 2026-12-13 09:00:00.000000

One column. Rollback: `alembic downgrade 0032`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0033"
down_revision = "0032"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("projects") as b:
        b.add_column(sa.Column("date_rule", sa.String(20), nullable=False, server_default="pm_applies"))


def downgrade() -> None:
    with op.batch_alter_table("projects") as b:
        b.drop_column("date_rule")
