"""hierarchy teams (levels with people) and the team a project works with

Revision ID: 0023
Revises: 0022
Create Date: 2026-12-03 09:00:00.000000

Additive. Rollback: `alembic downgrade 0022`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0023"
down_revision = "0022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("hierarchy_teams", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(150), nullable=False), sa.Column("description", sa.String(500), nullable=True),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("name"))
    op.create_table("hierarchy_team_levels", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("team_id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(120), nullable=False),
                    sa.Column("position", sa.Integer(), nullable=False, server_default="1"), sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["team_id"], ["hierarchy_teams.id"], ondelete="CASCADE"))
    op.create_index("ix_hierarchy_team_levels_team_id", "hierarchy_team_levels", ["team_id"])
    op.create_table("hierarchy_team_members", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("team_id", sa.Uuid(), nullable=False), sa.Column("level_id", sa.Uuid(), nullable=False),
                    sa.Column("user_id", sa.Uuid(), nullable=False), sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("team_id", "user_id"), sa.ForeignKeyConstraint(["team_id"], ["hierarchy_teams.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["level_id"], ["hierarchy_team_levels.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    for c in ("team_id", "level_id", "user_id"):
        op.create_index(f"ix_hierarchy_team_members_{c}", "hierarchy_team_members", [c])
    with op.batch_alter_table("projects") as b:
        b.add_column(sa.Column("team_id", sa.Uuid(), nullable=True))
        b.create_foreign_key("fk_projects_team", "hierarchy_teams", ["team_id"], ["id"], ondelete="SET NULL")
        b.create_index("ix_projects_team_id", ["team_id"])


def downgrade() -> None:
    with op.batch_alter_table("projects") as b:
        b.drop_index("ix_projects_team_id")
        b.drop_constraint("fk_projects_team", type_="foreignkey")
        b.drop_column("team_id")
    op.drop_table("hierarchy_team_members")
    op.drop_table("hierarchy_team_levels")
    op.drop_table("hierarchy_teams")
