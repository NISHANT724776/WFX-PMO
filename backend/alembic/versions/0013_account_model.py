"""account model (admin / internal / customer), designation, customer link, customer contact email

Revision ID: 0013
Revises: 0012
Create Date: 2026-11-26 10:00:00.000000
"""
from alembic import op
import sqlalchemy as sa

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None

ROLE_TO_ACCOUNT = {"super_admin": ("admin", None), "pmo": ("admin", "PMO Lead"), "project_manager": ("internal", "PM"),
                   "functional_consultant": ("internal", "Consultant"), "developer": ("internal", "Developer"), "qa": ("internal", "QA"),
                   "management": ("internal", "Management"), "customer_user": ("customer", "Customer contact")}


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("account_type", sa.String(length=12), nullable=False, server_default="internal"))
        b.add_column(sa.Column("designation", sa.String(length=60), nullable=True))
        b.add_column(sa.Column("customer_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("is_customer_admin", sa.Boolean(), nullable=False, server_default=sa.false()))
        b.create_foreign_key("fk_users_customer_id", "customers", ["customer_id"], ["id"])
        b.create_index("ix_users_customer_id", ["customer_id"])
    op.add_column("customers", sa.Column("contact_name", sa.String(length=150), nullable=True))
    op.add_column("customers", sa.Column("contact_email", sa.String(length=255), nullable=True))
    conn = op.get_bind()
    for code, (acct, desig) in ROLE_TO_ACCOUNT.items():
        conn.execute(sa.text("UPDATE users SET account_type = :a, designation = COALESCE(designation, :d) "
                             "WHERE role_id IN (SELECT id FROM roles WHERE code = :c)"), {"a": acct, "d": desig, "c": code})


def downgrade() -> None:
    op.drop_column("customers", "contact_email")
    op.drop_column("customers", "contact_name")
    with op.batch_alter_table("users") as b:
        b.drop_index("ix_users_customer_id")
        b.drop_constraint("fk_users_customer_id", type_="foreignkey")
        b.drop_column("is_customer_admin")
        b.drop_column("customer_id")
        b.drop_column("designation")
        b.drop_column("account_type")
