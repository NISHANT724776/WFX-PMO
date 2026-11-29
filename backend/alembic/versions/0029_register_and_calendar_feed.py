"""risk/issue/decision register and personal calendar feeds

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-09 09:00:00.000000

Two new tables. Rollback: `alembic downgrade 0028`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0029"
down_revision = "0028"
branch_labels = None
depends_on = None


def _ts():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    op.create_table("register_items", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("kind", sa.String(12), nullable=False),
                    sa.Column("title", sa.String(300), nullable=False), sa.Column("description", sa.Text()), sa.Column("status", sa.String(16), nullable=False),
                    sa.Column("impact", sa.String(8)), sa.Column("likelihood", sa.String(8)), sa.Column("owner_user_id", sa.Uuid()), sa.Column("due_date", sa.Date()),
                    sa.Column("response", sa.Text()), sa.Column("work_item_id", sa.Uuid()), sa.Column("created_by", sa.Uuid()), *_ts(), sa.PrimaryKeyConstraint("id"),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["owner_user_id"], ["users.id"], ondelete="SET NULL"),
                    sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="SET NULL"), sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"))
    op.create_index("ix_register_items_project_id", "register_items", ["project_id"])
    op.create_table("calendar_feeds", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("token", sa.String(80), nullable=False), *_ts(),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("user_id"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    op.create_index("ix_calendar_feeds_token", "calendar_feeds", ["token"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_calendar_feeds_token", table_name="calendar_feeds")
    op.drop_table("calendar_feeds")
    op.drop_index("ix_register_items_project_id", table_name="register_items")
    op.drop_table("register_items")
