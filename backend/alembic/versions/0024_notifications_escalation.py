"""notifications, the e-mail outbox, task escalation history and the escalation state of a task

Revision ID: 0024
Revises: 0023
Create Date: 2026-12-04 09:00:00.000000

Additive. Rollback: `alembic downgrade 0023`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0024"
down_revision = "0023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("notifications", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("kind", sa.String(20), nullable=False),
                    sa.Column("title", sa.String(300), nullable=False), sa.Column("body", sa.Text(), nullable=True), sa.Column("link", sa.String(300), nullable=True),
                    sa.Column("project_id", sa.Uuid(), nullable=True), sa.Column("work_item_id", sa.Uuid(), nullable=True),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("read_at", sa.DateTime(timezone=True), nullable=True),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"))
    op.create_index("ix_notifications_user_id", "notifications", ["user_id"])
    op.create_index("ix_notifications_project_id", "notifications", ["project_id"])
    op.create_index("ix_notifications_work_item_id", "notifications", ["work_item_id"])
    op.create_index("ix_notifications_user_unread", "notifications", ["user_id", "read_at"])
    op.create_table("outbound_emails", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("to_email", sa.String(255), nullable=False), sa.Column("subject", sa.String(300), nullable=False),
                    sa.Column("body", sa.Text(), nullable=False), sa.Column("kind", sa.String(20), nullable=False), sa.Column("status", sa.String(20), nullable=False, server_default="not_configured"),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
                    sa.Column("notification_id", sa.Uuid(), nullable=True), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_outbound_emails_to_email", "outbound_emails", ["to_email"])
    op.create_table("task_escalations", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False),
                    sa.Column("step", sa.Integer(), nullable=False), sa.Column("from_user_id", sa.Uuid(), nullable=True), sa.Column("to_user_id", sa.Uuid(), nullable=True),
                    sa.Column("level_name", sa.String(120), nullable=True), sa.Column("days_late", sa.Integer(), nullable=True),
                    sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.PrimaryKeyConstraint("id"),
                    sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["from_user_id"], ["users.id"], ondelete="SET NULL"), sa.ForeignKeyConstraint(["to_user_id"], ["users.id"], ondelete="SET NULL"))
    op.create_index("ix_task_escalations_work_item_id", "task_escalations", ["work_item_id"])
    op.create_index("ix_task_escalations_project_id", "task_escalations", ["project_id"])
    with op.batch_alter_table("work_items") as b:
        b.add_column(sa.Column("escalation_step", sa.Integer(), nullable=False, server_default="0"))
        b.add_column(sa.Column("escalated_at", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("work_items") as b:
        b.drop_column("escalated_at")
        b.drop_column("escalation_step")
    op.drop_table("task_escalations")
    op.drop_table("outbound_emails")
    op.drop_table("notifications")
