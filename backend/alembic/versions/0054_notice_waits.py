"""Choosable waits: how late a task is before the project manager and top management are told, per project, and the same on every automation rule

Revision ID: 0054
Revises: 0053
Create Date: 2026-12-04 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0054"
down_revision = "0053"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    cols = {c["name"] for c in insp.get_columns("projects")}
    with op.batch_alter_table("projects") as b:
        if "notice_pm_after" not in cols:
            b.add_column(sa.Column("notice_pm_after", sa.String(4), nullable=False, server_default="3"))
        if "notice_top_after" not in cols:
            b.add_column(sa.Column("notice_top_after", sa.String(4), nullable=False, server_default="5"))
    if "rule_followups" not in set(insp.get_table_names()):
        op.create_table(
            "rule_followups",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("rule_id", sa.Uuid(), sa.ForeignKey("automation_rules.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("work_item_id", sa.Uuid(), sa.ForeignKey("work_items.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("fired_on", sa.Date(), nullable=False),
            sa.Column("what", sa.String(300), nullable=False),
            sa.Column("state", sa.String(100)),
            sa.Column("pm_sent_at", sa.DateTime(timezone=True)),
            sa.Column("top_sent_at", sa.DateTime(timezone=True)),
            sa.Column("closed_at", sa.DateTime(timezone=True)),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )


def downgrade() -> None:
    op.drop_table("rule_followups")
    with op.batch_alter_table("projects") as b:
        b.drop_column("notice_top_after")
        b.drop_column("notice_pm_after")
