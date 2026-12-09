"""Hierarchy canvas: box type, text, size and position on the canvas; links that are not the hierarchy; sections and notes; canvas settings; versions

Revision ID: 0057
Revises: 0056
Create Date: 2026-12-09 10:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0057"
down_revision = "0056"
branch_labels = None
depends_on = None

NODE_COLS = (
    ("kind", sa.String(20)), ("subtitle", sa.String(200)), ("description", sa.Text()), ("meta", sa.JSON()),
    ("x", sa.Float()), ("y", sa.Float()), ("w", sa.Float()), ("h", sa.Float()), ("section_id", sa.Uuid()), ("edge", sa.JSON()),
)


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    have = {c["name"] for c in insp.get_columns("project_org_nodes")}
    with op.batch_alter_table("project_org_nodes") as b:
        for name, typ in NODE_COLS:
            if name not in have:
                b.add_column(sa.Column(name, typ))
        if "collapsed" not in have:
            b.add_column(sa.Column("collapsed", sa.Boolean(), nullable=False, server_default=sa.false()))
    tables = set(insp.get_table_names())
    stamps = (sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
              sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    if "project_org_sections" not in tables:
        op.create_table(
            "project_org_sections",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("kind", sa.String(10), nullable=False, server_default="section"),
            sa.Column("name", sa.String(150), nullable=False, server_default=""),
            sa.Column("description", sa.Text()),
            sa.Column("color", sa.String(20)),
            sa.Column("x", sa.Float(), nullable=False, server_default="0"),
            sa.Column("y", sa.Float(), nullable=False, server_default="0"),
            sa.Column("w", sa.Float(), nullable=False, server_default="480"),
            sa.Column("h", sa.Float(), nullable=False, server_default="320"),
            sa.Column("collapsed", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("position", sa.Integer(), nullable=False, server_default="0"),
            *[c.copy() for c in stamps],
        )
    if "project_org_links" not in tables:
        op.create_table(
            "project_org_links",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("source_id", sa.Uuid(), sa.ForeignKey("project_org_nodes.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("target_id", sa.Uuid(), sa.ForeignKey("project_org_nodes.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("kind", sa.String(20), nullable=False),
            sa.Column("label", sa.String(120)),
            sa.Column("notes", sa.Text()),
            sa.Column("style", sa.JSON()),
            *[c.copy() for c in stamps],
        )
    if "project_org_canvas" not in tables:
        op.create_table(
            "project_org_canvas",
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("root", sa.JSON()),
            sa.Column("viewport", sa.JSON()),
            sa.Column("settings", sa.JSON()),
            sa.Column("revision", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("updated_at", sa.DateTime(timezone=True)),
            sa.Column("updated_by", sa.Uuid()),
        )
    if "project_org_versions" not in tables:
        op.create_table(
            "project_org_versions",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("created_by", sa.Uuid()),
            sa.Column("label", sa.String(120)),
            sa.Column("auto", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("summary", sa.JSON()),
            sa.Column("snapshot", sa.JSON(), nullable=False),
        )


def downgrade() -> None:
    for t in ("project_org_versions", "project_org_canvas", "project_org_links", "project_org_sections"):
        op.drop_table(t)
    with op.batch_alter_table("project_org_nodes") as b:
        for name, _ in reversed(NODE_COLS):
            b.drop_column(name)
        b.drop_column("collapsed")
