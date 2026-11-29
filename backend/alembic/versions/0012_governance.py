"""project stage, grace overrides, customer-products, RACI

Revision ID: 0012
Revises: 0011
Create Date: 2026-11-23 15:00:00.000000
"""
from alembic import op
import sqlalchemy as sa

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def _base():
    return [sa.Column("id", sa.Uuid(), nullable=False), sa.Column("created_at", sa.DateTime(timezone=True), nullable=False), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False)]


def upgrade() -> None:
    op.add_column("projects", sa.Column("current_stage", sa.String(length=200), nullable=True))
    op.add_column("project_phases", sa.Column("grace_days", sa.Integer(), nullable=True))
    op.add_column("work_items", sa.Column("grace_days", sa.Integer(), nullable=True))
    op.add_column("work_items", sa.Column("delay_reason", sa.Text(), nullable=True))
    op.create_table("customer_products", *_base(),
                    sa.Column("customer_id", sa.Uuid(), nullable=False), sa.Column("product_id", sa.Uuid(), nullable=False),
                    sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("customer_id", "product_id"))
    op.create_index("ix_customer_products_customer_id", "customer_products", ["customer_id"])
    op.create_index("ix_customer_products_product_id", "customer_products", ["product_id"])
    op.create_table("project_stage_history", *_base(),
                    sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("stage", sa.String(length=200), nullable=False),
                    sa.Column("note", sa.Text(), nullable=True), sa.Column("changed_by", sa.Uuid(), nullable=True),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_project_stage_history_project_id", "project_stage_history", ["project_id"])
    op.create_table("raci_assignments", *_base(),
                    sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("subject_type", sa.String(length=12), nullable=False), sa.Column("subject_id", sa.Uuid(), nullable=True),
                    sa.Column("role", sa.String(length=1), nullable=False), sa.Column("resource_id", sa.Uuid(), nullable=True),
                    sa.Column("person_name", sa.String(length=150), nullable=False), sa.Column("person_key", sa.String(length=160), nullable=False),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["resource_id"], ["resources.id"], ondelete="SET NULL"),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("project_id", "subject_type", "subject_id", "person_key", "role"))
    op.create_index("ix_raci_assignments_project_id", "raci_assignments", ["project_id"])
    # back-fill: a customer owns the products its existing projects already use
    op.execute(sa.text("""INSERT INTO customer_products (id, created_at, updated_at, customer_id, product_id)
        SELECT DISTINCT lower(hex(randomblob(16))), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, p.customer_id, pp.product_id
        FROM project_products pp JOIN projects p ON p.id = pp.project_id""") if op.get_bind().dialect.name == "sqlite" else sa.text("""INSERT INTO customer_products (id, created_at, updated_at, customer_id, product_id)
        SELECT gen_random_uuid(), now(), now(), x.customer_id, x.product_id FROM (SELECT DISTINCT p.customer_id, pp.product_id FROM project_products pp JOIN projects p ON p.id = pp.project_id) x"""))


def downgrade() -> None:
    op.drop_table("raci_assignments")
    op.drop_table("project_stage_history")
    op.drop_table("customer_products")
    op.drop_column("work_items", "delay_reason")
    op.drop_column("work_items", "grace_days")
    op.drop_column("project_phases", "grace_days")
    op.drop_column("projects", "current_stage")
