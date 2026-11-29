"""whatsapp numbers and outbox

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-12 09:00:00.000000

Two nullable columns and one new table. Rollback: `alembic downgrade 0031`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0032"
down_revision = "0031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("whatsapp_number", sa.String(32)))
    op.add_column("customers", sa.Column("whatsapp_number", sa.String(32)))
    op.create_table("outbound_whatsapp", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("to_number", sa.String(32), nullable=False), sa.Column("body", sa.Text(), nullable=False),
                    sa.Column("kind", sa.String(20), nullable=False), sa.Column("status", sa.String(20), nullable=False, server_default="not_configured"),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("sent_at", sa.DateTime(timezone=True)),
                    sa.Column("notification_id", sa.Uuid()), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_outbound_whatsapp_to_number", "outbound_whatsapp", ["to_number"])


def downgrade() -> None:
    op.drop_index("ix_outbound_whatsapp_to_number", "outbound_whatsapp")
    op.drop_table("outbound_whatsapp")
    op.drop_column("customers", "whatsapp_number")
    op.drop_column("users", "whatsapp_number")
