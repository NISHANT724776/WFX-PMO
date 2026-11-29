"""per-person access rules (allow/deny overrides at global, customer or project scope) and an access version for optimistic concurrency

Revision ID: 0016
Revises: 0015
Create Date: 2026-11-27 09:00:00.000000

Additive. Nobody's access changes: with no rules, the permission set (template) decides exactly as before.
Rollback: `alembic downgrade 0015` drops the rules table and the version column.
"""
from alembic import op
import sqlalchemy as sa

revision = "0016"
down_revision = "0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("access_version", sa.Integer(), nullable=False, server_default="1"))
    op.create_table(
        "access_rules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("scope_type", sa.String(length=10), nullable=False, server_default="global"),
        sa.Column("scope_id", sa.Uuid(), nullable=True),
        sa.Column("kind", sa.String(length=10), nullable=False),
        sa.Column("key", sa.String(length=120), nullable=False),
        sa.Column("effect", sa.String(length=6), nullable=False),
        sa.Column("value", sa.String(length=20), nullable=False, server_default=""),
        sa.Column("reason", sa.String(length=300), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_access_rules_user_id", "access_rules", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_access_rules_user_id", table_name="access_rules")
    op.drop_table("access_rules")
    with op.batch_alter_table("users") as b:
        b.drop_column("access_version")
