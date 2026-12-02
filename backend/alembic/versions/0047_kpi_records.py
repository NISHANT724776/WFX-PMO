"""records for the weekly visibility KPIs: task closures, weekly logs, files sent with e-mails, and management levels

Revision ID: 0047
Revises: 0046
Create Date: 2026-12-03 12:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0047"
down_revision = "0046"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = insp.get_table_names()
    if "task_closures" not in have:
        op.create_table(
            "task_closures",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("work_item_id", sa.Uuid(), sa.ForeignKey("work_items.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="SET NULL"), nullable=True, index=True),
            sa.Column("product_id", sa.Uuid(), nullable=True),
            sa.Column("closed_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True),
            sa.Column("closed_on", sa.Date(), nullable=False),
            sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("due_date", sa.Date(), nullable=True),
            sa.Column("on_time", sa.Boolean(), nullable=True),
            sa.Column("remarks", sa.Text(), nullable=True),
            sa.Column("files", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("responsible_ids", sa.JSON(), nullable=True),
        )
        op.create_index("ix_task_closures_project_on", "task_closures", ["project_id", "closed_on"])
    if "weekly_logs" not in have:
        op.create_table(
            "weekly_logs",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("week_start", sa.Date(), nullable=False, index=True),
            sa.Column("status", sa.String(12), nullable=False, server_default="draft"),
            sa.Column("summary", sa.JSON(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("sent_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("recipients", sa.JSON(), nullable=True),
            sa.Column("attachments", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("review_comment", sa.Text(), nullable=True),
            sa.Column("decision_open", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.UniqueConstraint("kind", "customer_id", "week_start", name="uq_weekly_log"),
        )
    cols = {c["name"] for c in insp.get_columns("outbound_emails")}
    with op.batch_alter_table("outbound_emails") as b:
        if "attachment_count" not in cols:
            b.add_column(sa.Column("attachment_count", sa.Integer(), nullable=False, server_default="0"))
        if "weekly_log_id" not in cols:
            b.add_column(sa.Column("weekly_log_id", sa.Uuid(), nullable=True))
    if "is_management" not in {c["name"] for c in insp.get_columns("hierarchy_team_levels")}:
        with op.batch_alter_table("hierarchy_team_levels") as b:
            b.add_column(sa.Column("is_management", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table("hierarchy_team_levels") as b:
        b.drop_column("is_management")
    with op.batch_alter_table("outbound_emails") as b:
        b.drop_column("weekly_log_id")
        b.drop_column("attachment_count")
    op.drop_table("weekly_logs")
    op.drop_index("ix_task_closures_project_on", "task_closures")
    op.drop_table("task_closures")
