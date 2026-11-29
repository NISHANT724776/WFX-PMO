"""per-user screen preferences

Revision ID: 0026
Revises: 0025
Create Date: 2026-12-06 09:00:00.000000

One new table. Rollback: `alembic downgrade 0025`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0026"
down_revision = "0025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("user_prefs", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("key", sa.String(120), nullable=False),
                    sa.Column("value", sa.JSON(), nullable=True), sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.PrimaryKeyConstraint("id"),
                    sa.UniqueConstraint("user_id", "key"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    op.create_index("ix_user_prefs_user_id", "user_prefs", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_user_prefs_user_id", table_name="user_prefs")
    op.drop_table("user_prefs")
