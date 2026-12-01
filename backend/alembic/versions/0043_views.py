"""the Views master (plan and detail column sets) and a project's chosen plan view

Revision ID: 0043
Revises: 0042
Create Date: 2026-12-03 12:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0043"
down_revision = "0042"
branch_labels = None
depends_on = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    if "view_defs" not in insp.get_table_names():
        op.create_table(
            "view_defs",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("kind", sa.String(8), nullable=False, index=True),
            sa.Column("name", sa.String(120), nullable=False),
            sa.Column("description", sa.String(300), nullable=True),
            sa.Column("columns", sa.JSON(), nullable=True),
            sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        )
    if "plan_view_id" not in {c["name"] for c in insp.get_columns("projects")}:
        with op.batch_alter_table("projects") as b:
            b.add_column(sa.Column("plan_view_id", sa.Uuid(), sa.ForeignKey("view_defs.id", ondelete="SET NULL", name="fk_project_plan_view"), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("projects") as b:
        b.drop_column("plan_view_id")
    op.drop_table("view_defs")
