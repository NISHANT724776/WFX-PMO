"""automation rules

Revision ID: 0031
Revises: 0030
Create Date: 2026-12-11 09:00:00.000000

One new table. Rollback: `alembic downgrade 0030`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0031"
down_revision = "0030"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("automation_rules", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(200), nullable=False),
                    sa.Column("trigger", sa.String(24), nullable=False), sa.Column("condition", sa.JSON()), sa.Column("action", sa.String(24), nullable=False), sa.Column("params", sa.JSON()),
                    sa.Column("enabled", sa.Integer(), nullable=False, server_default="1"), sa.Column("run_count", sa.Integer(), nullable=False, server_default="0"),
                    sa.Column("last_run_at", sa.DateTime(timezone=True)), sa.Column("created_by", sa.Uuid()),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="SET NULL"))
    op.create_index("ix_automation_rules_project_id", "automation_rules", ["project_id"])


def downgrade() -> None:
    op.drop_index("ix_automation_rules_project_id", table_name="automation_rules")
    op.drop_table("automation_rules")
