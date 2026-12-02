"""ad-hoc tasks made from My tasks, outside any project, and their files

Revision ID: 0046
Revises: 0045
Create Date: 2026-12-03 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0046"
down_revision = "0045"
branch_labels = None
depends_on = None


def upgrade() -> None:
    have = sa.inspect(op.get_bind()).get_table_names()
    if "adhoc_tasks" not in have:
        op.create_table(
            "adhoc_tasks",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("title", sa.String(300), nullable=False),
            sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True),
            sa.Column("assignee_ids", sa.JSON(), nullable=True),
            sa.Column("responsible_ids", sa.JSON(), nullable=True),
            sa.Column("notification_ids", sa.JSON(), nullable=True),
            sa.Column("planned_date", sa.Date(), nullable=True),
            sa.Column("revised_date", sa.Date(), nullable=True),
            sa.Column("actual_date", sa.Date(), nullable=True),
            sa.Column("remarks", sa.Text(), nullable=True),
            sa.Column("status", sa.String(12), nullable=False, server_default="open"),
        )
    if "adhoc_files" not in have:
        op.create_table(
            "adhoc_files",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("task_id", sa.Uuid(), sa.ForeignKey("adhoc_tasks.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("filename", sa.String(255), nullable=False),
            sa.Column("content_type", sa.String(120), nullable=True),
            sa.Column("size_bytes", sa.Integer(), nullable=False),
            sa.Column("storage_name", sa.String(80), nullable=False),
            sa.Column("uploaded_by", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        )


def downgrade() -> None:
    op.drop_table("adhoc_files")
    op.drop_table("adhoc_tasks")
