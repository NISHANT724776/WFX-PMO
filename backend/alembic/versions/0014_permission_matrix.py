"""permission matrix: system flag on sets, customer-level access, view-only project grants

Revision ID: 0014
Revises: 0013
Create Date: 2026-11-26 14:00:00.000000

The matrix permissions themselves ("plan.edit" ...) and the conversion of each existing set are done by the idempotent seed
(app/seed.py), which runs on every start: it never overwrites a set once it holds matrix permissions.
"""
from alembic import op
import sqlalchemy as sa

revision = "0014"
down_revision = "0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("roles", sa.Column("is_system", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute("UPDATE roles SET is_system = :t".replace(":t", "TRUE" if op.get_bind().dialect.name == "postgresql" else "1"))
    op.add_column("user_project_access", sa.Column("access_level", sa.String(length=10), nullable=False, server_default="full"))
    op.create_table(
        "user_customer_access",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("customer_id", sa.Uuid(), nullable=False),
        sa.Column("access_level", sa.String(length=10), nullable=False, server_default="full"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "customer_id"),
    )


def downgrade() -> None:
    op.drop_table("user_customer_access")
    op.drop_column("user_project_access", "access_level")
    op.drop_column("roles", "is_system")
