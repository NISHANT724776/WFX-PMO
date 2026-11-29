"""task detail sheets (the detailed grid behind a task)

Revision ID: 0027
Revises: 0026
Create Date: 2026-12-07 09:00:00.000000

Two new tables. Rollback: `alembic downgrade 0026`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0027"
down_revision = "0026"
branch_labels = None
depends_on = None


def _ts():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    op.create_table("task_detail_sheets", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False),
                    sa.Column("title", sa.String(200), nullable=False), sa.Column("columns", sa.JSON(), nullable=True), *_ts(), sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("work_item_id"),
                    sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"))
    op.create_index("ix_task_detail_sheets_project_id", "task_detail_sheets", ["project_id"])
    op.create_table("task_detail_rows", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("sheet_id", sa.Uuid(), nullable=False), sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
                    sa.Column("data", sa.JSON(), nullable=True), *_ts(), sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["sheet_id"], ["task_detail_sheets.id"], ondelete="CASCADE"))
    op.create_index("ix_task_detail_rows_sheet_id", "task_detail_rows", ["sheet_id"])


def downgrade() -> None:
    op.drop_index("ix_task_detail_rows_sheet_id", table_name="task_detail_rows")
    op.drop_table("task_detail_rows")
    op.drop_index("ix_task_detail_sheets_project_id", table_name="task_detail_sheets")
    op.drop_table("task_detail_sheets")
