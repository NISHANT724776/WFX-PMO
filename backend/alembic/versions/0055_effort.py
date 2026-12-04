"""Effort in man-days: the project's budget and man-day length, planned and remaining effort on tasks, and time entries

Revision ID: 0055
Revises: 0054
Create Date: 2026-12-04 14:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0055"
down_revision = "0054"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = {c["name"] for c in insp.get_columns("projects")}
    with op.batch_alter_table("projects") as b:
        for name, typ in (("effort_budget_md", sa.Float()), ("hours_per_day", sa.Float()), ("effort_baseline_md", sa.Float()), ("effort_baseline_at", sa.DateTime(timezone=True))):
            if name not in have:
                b.add_column(sa.Column(name, typ))
    have = {c["name"] for c in insp.get_columns("work_items")}
    with op.batch_alter_table("work_items") as b:
        for name, typ in (("effort_planned_md", sa.Float()), ("effort_remaining_md", sa.Float()), ("effort_counts", sa.Integer())):
            if name not in have:
                b.add_column(sa.Column(name, typ))
    if "time_entries" not in set(insp.get_table_names()):
        op.create_table(
            "time_entries",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("work_item_id", sa.Uuid(), sa.ForeignKey("work_items.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("entry_date", sa.Date(), nullable=False, index=True),
            sa.Column("hours", sa.Float(), nullable=False),
            sa.Column("note", sa.String(300)),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("work_item_id", "user_id", "entry_date", name="uq_time_entry_day"),
        )


def downgrade() -> None:
    op.drop_table("time_entries")
    with op.batch_alter_table("work_items") as b:
        for name in ("effort_counts", "effort_remaining_md", "effort_planned_md"):
            b.drop_column(name)
    with op.batch_alter_table("projects") as b:
        for name in ("effort_baseline_at", "effort_baseline_md", "hours_per_day", "effort_budget_md"):
            b.drop_column(name)
