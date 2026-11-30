"""a customer can operate in more than one country

Revision ID: 0038
Revises: 0037
Create Date: 2026-12-16 10:00:00.000000

Adds customers.country_ids (a list of country ids). The first one stays in country_id, so older code keeps working. Existing customers get their one country.
"""
import json

import sqlalchemy as sa
from alembic import op

revision = "0038"
down_revision = "0037"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in sa.inspect(bind).get_columns("customers")}
    if "country_ids" not in cols:
        op.add_column("customers", sa.Column("country_ids", sa.JSON(), nullable=True))
    rows = bind.execute(sa.text("SELECT id, country_id FROM customers WHERE country_id IS NOT NULL")).fetchall()
    for cid, country in rows:
        bind.execute(sa.text("UPDATE customers SET country_ids = :v WHERE id = :i"), {"v": json.dumps([str(country)]), "i": cid})


def downgrade() -> None:
    op.drop_column("customers", "country_ids")
