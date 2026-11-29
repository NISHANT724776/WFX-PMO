"""task approvals

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-10 09:00:00.000000

One new table. Rollback: `alembic downgrade 0029`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0030"
down_revision = "0029"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("task_approvals", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False),
                    sa.Column("requested_by", sa.Uuid()), sa.Column("approver_user_id", sa.Uuid(), nullable=False), sa.Column("status", sa.String(12), nullable=False, server_default="pending"),
                    sa.Column("request_note", sa.Text()), sa.Column("decision_note", sa.Text()), sa.Column("decided_at", sa.DateTime(timezone=True)),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["requested_by"], ["users.id"], ondelete="SET NULL"), sa.ForeignKeyConstraint(["approver_user_id"], ["users.id"], ondelete="CASCADE"))
    op.create_index("ix_task_approvals_project_id", "task_approvals", ["project_id"])
    op.create_index("ix_task_approvals_work_item_id", "task_approvals", ["work_item_id"])
    op.create_index("ix_task_approvals_approver_user_id", "task_approvals", ["approver_user_id"])


def downgrade() -> None:
    op.drop_index("ix_task_approvals_approver_user_id", table_name="task_approvals")
    op.drop_index("ix_task_approvals_work_item_id", table_name="task_approvals")
    op.drop_index("ix_task_approvals_project_id", table_name="task_approvals")
    op.drop_table("task_approvals")
