"""customer type and notification e-mails, product vendor and details, project departments; the Resource master is removed

Revision ID: 0020
Revises: 0019
Create Date: 2026-11-30 09:00:00.000000

New columns are nullable, so no existing row changes. The `resources` table (and the unused `raci_assignments.resource_id`) is dropped: people are
now the system's users. Rollback: `alembic downgrade 0019` brings the empty table and the column back (rows that were in `resources` are not restored).
"""
import sqlalchemy as sa
from alembic import op

revision = "0020"
down_revision = "0019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("customers") as b:
        b.add_column(sa.Column("customer_type", sa.String(40), nullable=True))
        b.add_column(sa.Column("notification_emails", sa.JSON(), nullable=True))
        b.create_index("ix_customers_customer_type", ["customer_type"])
    with op.batch_alter_table("products") as b:
        b.add_column(sa.Column("vendor", sa.String(120), nullable=True))
        b.add_column(sa.Column("details", sa.Text(), nullable=True))
    op.create_table("project_departments", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("department_id", sa.Uuid(), nullable=False),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("project_id", "department_id"),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["department_id"], ["departments.id"]))
    op.create_index("ix_project_departments_project_id", "project_departments", ["project_id"])
    op.create_index("ix_project_departments_department_id", "project_departments", ["department_id"])
    with op.batch_alter_table("raci_assignments") as b:
        b.drop_column("resource_id")
    op.drop_table("resources")


def downgrade() -> None:
    op.create_table("resources", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("full_name", sa.String(150), nullable=False), sa.Column("email", sa.String(255), nullable=True),
                    sa.Column("department_id", sa.Uuid(), nullable=True), sa.Column("user_id", sa.Uuid(), nullable=True), sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["department_id"], ["departments.id"]), sa.ForeignKeyConstraint(["user_id"], ["users.id"]))
    with op.batch_alter_table("raci_assignments") as b:
        b.add_column(sa.Column("resource_id", sa.Uuid(), nullable=True))
    op.drop_table("project_departments")
    with op.batch_alter_table("products") as b:
        b.drop_column("details")
        b.drop_column("vendor")
    with op.batch_alter_table("customers") as b:
        b.drop_index("ix_customers_customer_type")
        b.drop_column("notification_emails")
        b.drop_column("customer_type")
