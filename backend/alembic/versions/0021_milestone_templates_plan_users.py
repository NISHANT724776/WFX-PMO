"""milestone templates, and the responsible and notification user on a plan task

Revision ID: 0021
Revises: 0020
Create Date: 2026-12-01 09:00:00.000000

Additive: two new tables and two nullable columns. Rollback: `alembic downgrade 0020`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0021"
down_revision = "0020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table("milestone_templates", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(150), nullable=False), sa.Column("description", sa.String(500), nullable=True),
                    sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("name"))
    op.create_table("milestone_template_items", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("template_id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(300), nullable=False),
                    sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"), sa.Column("tasks", sa.JSON(), nullable=True),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["template_id"], ["milestone_templates.id"], ondelete="CASCADE"))
    op.create_index("ix_milestone_template_items_template_id", "milestone_template_items", ["template_id"])
    with op.batch_alter_table("work_items") as b:
        b.add_column(sa.Column("responsible_user_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("notification_user_id", sa.Uuid(), nullable=True))
        b.create_foreign_key("fk_wi_responsible_user", "users", ["responsible_user_id"], ["id"], ondelete="SET NULL")
        b.create_foreign_key("fk_wi_notification_user", "users", ["notification_user_id"], ["id"], ondelete="SET NULL")
        b.create_index("ix_work_items_responsible_user_id", ["responsible_user_id"])
        b.create_index("ix_work_items_notification_user_id", ["notification_user_id"])


def downgrade() -> None:
    with op.batch_alter_table("work_items") as b:
        b.drop_index("ix_work_items_notification_user_id")
        b.drop_index("ix_work_items_responsible_user_id")
        b.drop_constraint("fk_wi_notification_user", type_="foreignkey")
        b.drop_constraint("fk_wi_responsible_user", type_="foreignkey")
        b.drop_column("notification_user_id")
        b.drop_column("responsible_user_id")
    op.drop_table("milestone_template_items")
    op.drop_table("milestone_templates")
