"""Pending items: the WFX department an item is pending with, and when someone was last reminded about it

Revision ID: 0056
Revises: 0055
Create Date: 2026-12-04 16:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0056"
down_revision = "0055"
branch_labels = None
depends_on = None


def upgrade() -> None:
    have = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("dependency_items")}
    with op.batch_alter_table("dependency_items") as b:
        if "department_id" not in have:
            b.add_column(sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", name="fk_di_department"), nullable=True))
        if "last_notified_at" not in have:
            b.add_column(sa.Column("last_notified_at", sa.DateTime(timezone=True)))
        if "notify_count" not in have:
            b.add_column(sa.Column("notify_count", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    with op.batch_alter_table("dependency_items") as b:
        b.drop_column("notify_count")
        b.drop_column("last_notified_at")
        b.drop_column("department_id")
