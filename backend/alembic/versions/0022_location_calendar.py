"""a holiday calendar on each location

Revision ID: 0022
Revises: 0021
Create Date: 2026-12-02 09:00:00.000000

One nullable column. Rollback: `alembic downgrade 0021`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0022"
down_revision = "0021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("locations") as b:
        b.add_column(sa.Column("calendar_id", sa.Uuid(), nullable=True))
        b.create_foreign_key("fk_locations_calendar", "calendars", ["calendar_id"], ["id"], ondelete="SET NULL")
        b.create_index("ix_locations_calendar_id", ["calendar_id"])


def downgrade() -> None:
    with op.batch_alter_table("locations") as b:
        b.drop_index("ix_locations_calendar_id")
        b.drop_constraint("fk_locations_calendar", type_="foreignkey")
        b.drop_column("calendar_id")
