"""Customers in support: engagement and support type on the customer and per department, allocation roles, assignments, support tasks

Revision ID: 0058
Revises: 0057
Create Date: 2026-12-09 14:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0058"
down_revision = "0057"
branch_labels = None
depends_on = None


def _stamps():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = {c["name"] for c in insp.get_columns("customers")}
    with op.batch_alter_table("customers") as b:
        if "engagement" not in have:
            b.add_column(sa.Column("engagement", sa.String(16)))
            b.create_index("ix_customers_engagement", ["engagement"])
        if "support_type" not in have:
            b.add_column(sa.Column("support_type", sa.String(12)))
    tables = set(insp.get_table_names())
    if "support_roles" not in tables:
        op.create_table(
            "support_roles",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("code", sa.String(40), nullable=False, unique=True),
            sa.Column("name", sa.String(80), nullable=False),
            sa.Column("function", sa.String(80), nullable=False),
            sa.Column("side", sa.String(16), nullable=False, server_default="support"),
            sa.Column("level", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            *_stamps(),
        )
    if "customer_departments" not in tables:
        op.create_table(
            "customer_departments",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("engagement", sa.String(16), nullable=False, server_default="support"),
            sa.Column("support_type", sa.String(12)),
            sa.Column("team_id", sa.Uuid(), sa.ForeignKey("hierarchy_teams.id", ondelete="SET NULL"), index=True),
            sa.Column("notes", sa.Text()),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            *_stamps(),
            sa.UniqueConstraint("customer_id", "department_id"),
        )
    if "support_assignments" not in tables:
        op.create_table(
            "support_assignments",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("role_id", sa.Uuid(), sa.ForeignKey("support_roles.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE"), index=True),
            sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", ondelete="CASCADE"), index=True),
            sa.Column("team_id", sa.Uuid(), sa.ForeignKey("hierarchy_teams.id", ondelete="CASCADE"), index=True),
            *_stamps(),
        )
    if "support_tasks" not in tables:
        op.create_table(
            "support_tasks",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("ref", sa.String(60), nullable=False, unique=True),
            sa.Column("seq", sa.Integer(), nullable=False),
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("department_id", sa.Uuid(), sa.ForeignKey("departments.id", ondelete="SET NULL"), index=True),
            sa.Column("role_id", sa.Uuid(), sa.ForeignKey("support_roles.id", ondelete="SET NULL"), index=True),
            sa.Column("title", sa.String(300), nullable=False),
            sa.Column("description", sa.Text()),
            sa.Column("external_ref", sa.String(60)),
            sa.Column("status", sa.String(20), nullable=False, server_default="open"),
            sa.Column("priority", sa.String(10), nullable=False, server_default="medium"),
            sa.Column("assignee_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL"), index=True),
            sa.Column("due_date", sa.Date()),
            sa.Column("done_on", sa.Date()),
            sa.Column("effort_estimate_h", sa.Float()),
            sa.Column("effort_logged_h", sa.Float()),
            sa.Column("customer_visible", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
            sa.Column("closed_at", sa.DateTime(timezone=True)),
            *_stamps(),
        )


def downgrade() -> None:
    for t in ("support_tasks", "support_assignments", "customer_departments", "support_roles"):
        op.drop_table(t)
    with op.batch_alter_table("customers") as b:
        b.drop_index("ix_customers_engagement")
        b.drop_column("support_type")
        b.drop_column("engagement")
