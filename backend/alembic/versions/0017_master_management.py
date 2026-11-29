"""master management: countries, fuller customers/products/locations, product colors/sizes/variants, customer-location mapping

Revision ID: 0017
Revises: 0016
Create Date: 2026-11-27 12:00:00.000000

Non-destructive. Existing rows keep their codes, names and mappings. Customers without a contact e-mail get a flagged placeholder
(*@placeholder.invalid) so the column rules can apply; the screen asks for the real address on the next save.
Rollback: `alembic downgrade 0016` drops the new tables and columns.
"""
import uuid

import sqlalchemy as sa
from alembic import op

from app.core.countries import COUNTRIES, find_code

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def _u(v):
    return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))  # raw SQL returns SQLite ids as hex text


def upgrade() -> None:
    bind = op.get_bind()
    pg = bind.dialect.name == "postgresql"
    op.create_table("countries", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("code", sa.String(2), nullable=False), sa.Column("name", sa.String(100), nullable=False),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("code"))
    op.create_index("ix_countries_name", "countries", ["name"])
    countries = sa.table("countries", sa.column("id", sa.Uuid()), sa.column("code", sa.String()), sa.column("name", sa.String()))
    ids = {c: uuid.uuid4() for c, _ in COUNTRIES}
    op.bulk_insert(countries, [{"id": ids[c], "code": c, "name": n} for c, n in COUNTRIES])

    with op.batch_alter_table("customers") as b:
        b.add_column(sa.Column("country_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("phone", sa.String(40), nullable=True))
        b.add_column(sa.Column("status", sa.String(10), nullable=False, server_default="ACTIVE"))
        b.add_column(sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
        b.create_foreign_key("fk_customers_country_id_countries", "countries", ["country_id"], ["id"])
        b.create_index("ix_customers_country_id", ["country_id"])
    with op.batch_alter_table("products") as b:
        b.add_column(sa.Column("category", sa.String(100), nullable=True))
        b.add_column(sa.Column("status", sa.String(10), nullable=False, server_default="ACTIVE"))
        b.add_column(sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
        b.create_index("ix_products_category", ["category"])
    with op.batch_alter_table("locations") as b:
        b.add_column(sa.Column("address", sa.String(300), nullable=True))
        b.add_column(sa.Column("city", sa.String(100), nullable=True))
        b.add_column(sa.Column("country_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("status", sa.String(10), nullable=False, server_default="ACTIVE"))
        b.add_column(sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
        b.create_foreign_key("fk_locations_country_id_countries", "countries", ["country_id"], ["id"])
        b.create_index("ix_locations_country_id", ["country_id"])
        b.create_index("ix_locations_city", ["city"])

    op.create_table("product_colors", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("product_id", sa.Uuid(), nullable=False),
                    sa.Column("color_code", sa.String(30), nullable=False), sa.Column("color_name", sa.String(80), nullable=False),
                    sa.Column("hex", sa.String(7), nullable=False, server_default="#808080"), sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"), sa.UniqueConstraint("product_id", "color_code"))
    op.create_index("ix_product_colors_product_id", "product_colors", ["product_id"])
    op.create_table("product_sizes", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("product_id", sa.Uuid(), nullable=False),
                    sa.Column("size_code", sa.String(30), nullable=False), sa.Column("size_label", sa.String(60), nullable=False), sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"), sa.UniqueConstraint("product_id", "size_code"))
    op.create_index("ix_product_sizes_product_id", "product_sizes", ["product_id"])
    op.create_table("product_variants", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("product_id", sa.Uuid(), nullable=False),
                    sa.Column("color_id", sa.Uuid(), nullable=False), sa.Column("size_id", sa.Uuid(), nullable=False), sa.Column("sku", sa.String(80), nullable=True),
                    sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["color_id"], ["product_colors.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["size_id"], ["product_sizes.id"], ondelete="CASCADE"),
                    sa.UniqueConstraint("product_id", "color_id", "size_id"))
    op.create_index("ix_product_variants_product_id", "product_variants", ["product_id"])
    op.create_index("ix_product_variants_sku", "product_variants", ["sku"])
    op.create_table("customer_locations", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("customer_id", sa.Uuid(), nullable=False), sa.Column("location_id", sa.Uuid(), nullable=False),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"), sa.UniqueConstraint("customer_id", "location_id"))
    op.create_index("ix_customer_locations_customer_id", "customer_locations", ["customer_id"])
    op.create_index("ix_customer_locations_location_id", "customer_locations", ["location_id"])

    # ---- carry the old data over
    false = "false" if pg else "0"
    for t in ("customers", "products", "locations"):
        op.execute(f"UPDATE {t} SET status = 'INACTIVE' WHERE is_active = {false}")
    for t in ("customers", "locations"):
        for rid, name in bind.execute(sa.text(f"SELECT id, country FROM {t} WHERE country IS NOT NULL")).fetchall():
            code = find_code(name)
            if code:
                bind.execute(sa.text(f"UPDATE {t} SET country_id = :c WHERE id = :i").bindparams(sa.bindparam("c", type_=sa.Uuid()), sa.bindparam("i", type_=sa.Uuid())), {"c": ids[code], "i": _u(rid)})
    for rid, code in bind.execute(sa.text("SELECT id, code FROM customers WHERE contact_email IS NULL OR trim(contact_email) = ''")).fetchall():
        bind.execute(sa.text("UPDATE customers SET contact_email = :e WHERE id = :i").bindparams(sa.bindparam("i", type_=sa.Uuid())), {"e": f"needs-email+{code.lower()}@placeholder.invalid", "i": _u(rid)})
    # a product a project already uses must be mapped to that project's customer, or the new "unmap" rules would be broken from day one
    for cid, pid in bind.execute(sa.text("SELECT DISTINCT p.customer_id, pp.product_id FROM project_products pp JOIN projects p ON p.id = pp.project_id "
                                          "WHERE NOT EXISTS (SELECT 1 FROM customer_products cp WHERE cp.customer_id = p.customer_id AND cp.product_id = pp.product_id)")).fetchall():
        bind.execute(sa.text("INSERT INTO customer_products (id, customer_id, product_id, created_at, updated_at) VALUES (:i, :c, :p, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)")
                     .bindparams(*(sa.bindparam(k, type_=sa.Uuid()) for k in ("i", "c", "p"))), {"i": uuid.uuid4(), "c": _u(cid), "p": _u(pid)})
    for cid, lid in bind.execute(sa.text("SELECT DISTINCT p.customer_id, ps.location_id FROM project_sites ps JOIN projects p ON p.id = ps.project_id")).fetchall():
        bind.execute(sa.text("INSERT INTO customer_locations (id, customer_id, location_id, created_at, updated_at) VALUES (:i, :c, :l, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)")
                     .bindparams(*(sa.bindparam(k, type_=sa.Uuid()) for k in ("i", "c", "l"))), {"i": uuid.uuid4(), "c": _u(cid), "l": _u(lid)})
    op.create_index("uq_customers_email_lower", "customers", [sa.text("lower(contact_email)")], unique=True)


def downgrade() -> None:
    op.drop_index("uq_customers_email_lower", table_name="customers")
    for t in ("customer_locations", "product_variants", "product_sizes", "product_colors"):
        op.drop_table(t)
    with op.batch_alter_table("locations") as b:
        b.drop_index("ix_locations_city")
        b.drop_index("ix_locations_country_id")
        b.drop_constraint("fk_locations_country_id_countries", type_="foreignkey")
        for c in ("version", "status", "country_id", "city", "address"):
            b.drop_column(c)
    with op.batch_alter_table("products") as b:
        b.drop_index("ix_products_category")
        for c in ("version", "status", "category"):
            b.drop_column(c)
    with op.batch_alter_table("customers") as b:
        b.drop_index("ix_customers_country_id")
        b.drop_constraint("fk_customers_country_id_countries", type_="foreignkey")
        for c in ("version", "status", "phone", "country_id"):
            b.drop_column(c)
    op.drop_index("ix_countries_name", table_name="countries")
    op.drop_table("countries")
