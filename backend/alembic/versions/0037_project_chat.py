"""project chat

Revision ID: 0037
Revises: 0036
Create Date: 2026-12-16 09:00:00.000000

Two new tables. Rollback: `alembic downgrade 0036`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0037"
down_revision = "0036"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("chat_messages", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("author_id", sa.Uuid()), sa.Column("body", sa.Text(), nullable=False),
                    sa.Column("mentions", sa.JSON()), sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("deleted_at", sa.DateTime(timezone=True)),
                    sa.Column("deleted_by", sa.Uuid()), sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["author_id"], ["users.id"], ondelete="SET NULL"), sa.ForeignKeyConstraint(["deleted_by"], ["users.id"], ondelete="SET NULL"))
    op.create_index("ix_chat_messages_project_id", "chat_messages", ["project_id"])
    op.create_index("ix_chat_project_created", "chat_messages", ["project_id", "created_at"])
    op.create_table("chat_reads", sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("last_read_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("user_id", "project_id"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"))


def downgrade() -> None:
    op.drop_table("chat_reads")
    op.drop_index("ix_chat_project_created", "chat_messages")
    op.drop_index("ix_chat_messages_project_id", "chat_messages")
    op.drop_table("chat_messages")
