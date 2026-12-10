"""Support tasks like a plan: dashboard fields (issue type, raised by, pending with, team), remarks, plan dates, people per task,
custom column values, proof files; and each customer's support task columns

Revision ID: 0060
Revises: 0059
Create Date: 2026-12-09 20:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0060"
down_revision = "0059"
branch_labels = None
depends_on = None

TASK_COLS = [
    ("issue_type", sa.String(24)), ("raised_by", sa.String(10)), ("pending_with", sa.String(10)), ("assigned_team", sa.String(10)),
    ("remarks", sa.Text()), ("report_priority", sa.String(12)), ("planned_start", sa.Date()), ("revised_finish", sa.Date()),
    ("actual_start", sa.Date()), ("people", sa.JSON()), ("extra", sa.JSON()),
]


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = {c["name"] for c in insp.get_columns("support_tasks")}
    with op.batch_alter_table("support_tasks") as b:
        for name, typ in TASK_COLS:
            if name not in have:
                b.add_column(sa.Column(name, typ))
        if "issue_type" not in have:
            b.create_index("ix_support_tasks_issue_type", ["issue_type"])
    if "support_columns" not in {c["name"] for c in insp.get_columns("customers")}:
        with op.batch_alter_table("customers") as b:
            b.add_column(sa.Column("support_columns", sa.JSON()))
    if "support_files" not in set(insp.get_table_names()):
        op.create_table(
            "support_files",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("task_id", sa.Uuid(), sa.ForeignKey("support_tasks.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("filename", sa.String(255), nullable=False),
            sa.Column("content_type", sa.String(120)),
            sa.Column("size_bytes", sa.Integer(), nullable=False),
            sa.Column("storage_name", sa.String(80), nullable=False),
            sa.Column("uploaded_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )


def downgrade() -> None:
    op.drop_table("support_files")
    with op.batch_alter_table("customers") as b:
        b.drop_column("support_columns")
    with op.batch_alter_table("support_tasks") as b:
        b.drop_index("ix_support_tasks_issue_type")
        for name, _ in reversed(TASK_COLS):
            b.drop_column(name)
