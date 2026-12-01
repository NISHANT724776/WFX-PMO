"""project versions: the plan a project had before an overwrite import is kept as Version 0, 1, 2 ...

Revision ID: 0041
Revises: 0040
Create Date: 2026-12-02 15:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0041"
down_revision = "0040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if "project_versions" in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        "project_versions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("created_by_name", sa.String(200), nullable=True),
        sa.Column("source_filename", sa.String(300), nullable=True),
        sa.Column("summary", sa.JSON(), nullable=True),
        sa.Column("snapshot", sa.JSON(), nullable=True),
        sa.UniqueConstraint("project_id", "version", name="uq_project_version"),
    )


def downgrade() -> None:
    op.drop_table("project_versions")
