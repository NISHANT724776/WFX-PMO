"""a project's own departments, teams and team organisation charts

Revision ID: 0048
Revises: 0047
Create Date: 2026-12-03 15:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0048"
down_revision = "0047"
branch_labels = None
depends_on = None


def upgrade() -> None:
    have = sa.inspect(op.get_bind()).get_table_names()
    ts = [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
          sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]
    if "project_org_departments" not in have:
        op.create_table("project_org_departments", sa.Column("id", sa.Uuid(), primary_key=True), *[c.copy() for c in ts],
                        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
                        sa.Column("name", sa.String(120), nullable=False), sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
    if "project_org_teams" not in have:
        op.create_table("project_org_teams", sa.Column("id", sa.Uuid(), primary_key=True), *[c.copy() for c in ts],
                        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
                        sa.Column("department_id", sa.Uuid(), sa.ForeignKey("project_org_departments.id", ondelete="CASCADE"), nullable=False, index=True),
                        sa.Column("name", sa.String(150), nullable=False), sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
    if "project_org_nodes" not in have:
        op.create_table("project_org_nodes", sa.Column("id", sa.Uuid(), primary_key=True),
                        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
                        sa.Column("team_id", sa.Uuid(), sa.ForeignKey("project_org_teams.id", ondelete="CASCADE"), nullable=False, index=True),
                        sa.Column("parent_id", sa.Uuid(), sa.ForeignKey("project_org_nodes.id", ondelete="CASCADE"), nullable=True, index=True),
                        sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
                        sa.Column("designation", sa.String(120), nullable=False),
                        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True))


def downgrade() -> None:
    op.drop_table("project_org_nodes")
    op.drop_table("project_org_teams")
    op.drop_table("project_org_departments")
