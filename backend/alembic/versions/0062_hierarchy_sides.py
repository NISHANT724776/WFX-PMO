"""Hierarchies get two tabs (Customer and WFX), and customers get their own hierarchy canvas in the Customer Hub

Revision ID: 0062
Revises: 0061
Create Date: 2026-12-10 18:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0062"
down_revision = "0061"
branch_labels = None
depends_on = None

TABLES = ("project_org_nodes", "project_org_links", "project_org_sections", "project_org_versions")


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    for t in TABLES:
        have = {c["name"] for c in insp.get_columns(t)}
        with op.batch_alter_table(t) as b:
            if "customer_id" not in have:
                b.add_column(sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE", name=f"fk_{t}_customer"), nullable=True))
                b.create_index(f"ix_{t}_customer_id", ["customer_id"])
            if "side" not in have:
                b.add_column(sa.Column("side", sa.String(10), nullable=False, server_default="wfx"))
            b.alter_column("project_id", existing_type=sa.Uuid(), nullable=True)
    if "customer_view" not in {c["name"] for c in insp.get_columns("project_org_canvas")}:
        with op.batch_alter_table("project_org_canvas") as b:
            b.add_column(sa.Column("customer_view", sa.JSON()))
    if "customer_org_canvas" not in insp.get_table_names():
        op.create_table(
            "customer_org_canvas",
            sa.Column("customer_id", sa.Uuid(), sa.ForeignKey("customers.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("root", sa.JSON()), sa.Column("viewport", sa.JSON()), sa.Column("settings", sa.JSON()),
            sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("updated_at", sa.DateTime(timezone=True)), sa.Column("updated_by", sa.Uuid()), sa.Column("customer_view", sa.JSON()),
        )
    # boxes of a project tree that stood for a customer team (and everything under them) move to the project's Customer tab
    nodes = bind.execute(sa.text("SELECT id, project_id, parent_id, hierarchy_team_id FROM project_org_nodes WHERE team_id IS NULL AND project_id IS NOT NULL")).fetchall()
    kinds = dict(bind.execute(sa.text("SELECT id, kind FROM hierarchy_teams")).fetchall())
    by = {str(n[0]): n for n in nodes}
    cust = set()
    for n in nodes:
        cur = n
        while cur is not None:
            if cur[3] is not None and kinds.get(cur[3]) == "customer" or (cur[3] is not None and kinds.get(str(cur[3])) == "customer"):
                cust.add(str(n[0]))
                break
            cur = by.get(str(cur[2])) if cur[2] is not None else None
    for nid in cust:
        n = by[nid]
        top = n[2] is None or str(n[2]) not in cust
        bind.execute(sa.text("UPDATE project_org_nodes SET side='customer'" + (", parent_id=NULL" if top else "") + " WHERE id=:i"), {"i": n[0]})
    if cust:  # a dashed link can only join boxes of the same tab
        bind.execute(sa.text("DELETE FROM project_org_links WHERE (SELECT side FROM project_org_nodes WHERE id=source_id) <> (SELECT side FROM project_org_nodes WHERE id=target_id)"))
        bind.execute(sa.text("UPDATE project_org_links SET side=(SELECT side FROM project_org_nodes WHERE id=source_id)"))


def downgrade() -> None:
    op.drop_table("customer_org_canvas")
    with op.batch_alter_table("project_org_canvas") as b:
        b.drop_column("customer_view")
    for t in TABLES:
        with op.batch_alter_table(t) as b:
            b.drop_index(f"ix_{t}_customer_id")
            b.drop_column("customer_id")
            b.drop_column("side")
