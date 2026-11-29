"""organisation hierarchy, escalation levels, per-project escalation matrix and task assignees

Revision ID: 0019
Revises: 0018
Create Date: 2026-11-29 09:00:00.000000

Additive only: four new tables, no existing table or row is changed. Rollback: `alembic downgrade 0018` drops them.
"""
import sqlalchemy as sa
from alembic import op

revision = "0019"
down_revision = "0018"
branch_labels = None
depends_on = None


def _ts():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    op.create_table("hierarchy_levels", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(120), nullable=False), sa.Column("rank", sa.Integer(), nullable=False),
                    sa.Column("description", sa.String(300), nullable=True), sa.Column("designations", sa.JSON(), nullable=True), *_ts(),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("name"))
    op.create_index("ix_hierarchy_levels_rank", "hierarchy_levels", ["rank"])
    op.create_table("escalation_levels", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(120), nullable=False), sa.Column("rank", sa.Integer(), nullable=False),
                    sa.Column("response_hours", sa.Integer(), nullable=True), sa.Column("description", sa.String(300), nullable=True), sa.Column("hierarchy_level_id", sa.Uuid(), nullable=True), *_ts(),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("name"), sa.ForeignKeyConstraint(["hierarchy_level_id"], ["hierarchy_levels.id"], ondelete="SET NULL"))
    op.create_index("ix_escalation_levels_rank", "escalation_levels", ["rank"])
    op.create_table("project_escalations", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("escalation_level_id", sa.Uuid(), nullable=False),
                    sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("position", sa.Integer(), nullable=False, server_default="0"), *_ts(),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("project_id", "escalation_level_id", "user_id"),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["escalation_level_id"], ["escalation_levels.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    for c in ("project_id", "escalation_level_id", "user_id"):
        op.create_index(f"ix_project_escalations_{c}", "project_escalations", [c])
    op.create_table("work_item_assignees", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False),
                    sa.Column("role", sa.String(10), nullable=False, server_default="helper"), *_ts(),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("work_item_id", "user_id"),
                    sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    for c in ("work_item_id", "user_id"):
        op.create_index(f"ix_work_item_assignees_{c}", "work_item_assignees", [c])


def downgrade() -> None:
    op.drop_table("work_item_assignees")
    op.drop_table("project_escalations")
    op.drop_table("escalation_levels")
    op.drop_table("hierarchy_levels")
