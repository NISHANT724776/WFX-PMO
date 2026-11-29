"""calendars (weekly offs, holidays), the fuller project record, project locations and the workspace placeholder

Revision ID: 0018
Revises: 0017
Create Date: 2026-11-28 09:00:00.000000

Non-destructive. Existing projects keep their codes, dates, owners and products. Their status "Planned" becomes DRAFT (the new status set is
DRAFT, ACTIVE, ON_HOLD, CLOSED); every existing project is given the default calendar and a workspace placeholder, and its sites are copied into
project_locations. Projects that break the new rules are NOT changed: the app flags them (needs_review) the first time it starts, for the Data Fix report.
Rollback: `alembic downgrade 0017` drops the new tables and columns (DRAFT goes back to Planned).
"""
import uuid

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def _u(v):
    return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))


def upgrade() -> None:
    bind = op.get_bind()
    op.create_table("calendars", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("name", sa.String(120), nullable=False), sa.Column("description", sa.String(300), nullable=True),
                    sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()), sa.Column("status", sa.String(10), nullable=False, server_default="ACTIVE"),
                    sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("name"))
    op.create_table("calendar_weekly_offs", sa.Column("calendar_id", sa.Uuid(), nullable=False), sa.Column("weekday", sa.Integer(), nullable=False),
                    sa.PrimaryKeyConstraint("calendar_id", "weekday"), sa.ForeignKeyConstraint(["calendar_id"], ["calendars.id"], ondelete="CASCADE"))
    with op.batch_alter_table("projects") as b:
        b.add_column(sa.Column("calendar_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("primary_location_id", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("version", sa.Integer(), nullable=False, server_default="1"))
        b.add_column(sa.Column("created_by", sa.Uuid(), nullable=True))
        b.add_column(sa.Column("needs_review", sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("review_notes", sa.String(500), nullable=True))
        b.create_foreign_key("fk_projects_calendar_id_calendars", "calendars", ["calendar_id"], ["id"])
        b.create_foreign_key("fk_projects_primary_location_id_locations", "locations", ["primary_location_id"], ["id"])
        b.create_foreign_key("fk_projects_created_by_users", "users", ["created_by"], ["id"])
        b.create_index("ix_projects_calendar_id", ["calendar_id"])
    op.create_table("calendar_holidays", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("calendar_id", sa.Uuid(), nullable=False), sa.Column("date", sa.Date(), nullable=False),
                    sa.Column("name", sa.String(150), nullable=False), sa.Column("type", sa.String(10), nullable=False, server_default="PUBLIC"),
                    sa.Column("customer_id", sa.Uuid(), nullable=True), sa.Column("location_id", sa.Uuid(), nullable=True), sa.Column("project_id", sa.Uuid(), nullable=True),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["calendar_id"], ["calendars.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"),
                    sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
                    sa.UniqueConstraint("calendar_id", "date", "type", "customer_id", "location_id", "project_id", name="uq_calendar_holiday"))
    op.create_index("ix_calendar_holidays_calendar_id", "calendar_holidays", ["calendar_id"])
    op.create_index("ix_calendar_holidays_date", "calendar_holidays", ["date"])
    op.create_table("project_locations", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False), sa.Column("location_id", sa.Uuid(), nullable=False),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.ForeignKeyConstraint(["location_id"], ["locations.id"]),
                    sa.UniqueConstraint("project_id", "location_id"))
    op.create_index("ix_project_locations_project_id", "project_locations", ["project_id"])
    op.create_index("ix_project_locations_location_id", "project_locations", ["location_id"])
    op.create_table("project_workspaces", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("project_id", sa.Uuid(), nullable=False),
                    sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()), sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
                    sa.PrimaryKeyConstraint("id"), sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"), sa.UniqueConstraint("project_id"))

    # ---- the default calendar and the carry-over of existing projects
    cal = uuid.uuid4()
    bind.execute(sa.text("INSERT INTO calendars (id, name, description, is_default, status, version) VALUES (:i, 'Default calendar', 'Monday to Friday working, Saturday and Sunday off', :d, 'ACTIVE', 1)")
                 .bindparams(sa.bindparam("i", type_=sa.Uuid()), sa.bindparam("d", type_=sa.Boolean())), {"i": cal, "d": True})
    for wd in (5, 6):
        bind.execute(sa.text("INSERT INTO calendar_weekly_offs (calendar_id, weekday) VALUES (:c, :w)").bindparams(sa.bindparam("c", type_=sa.Uuid())), {"c": cal, "w": wd})
    bind.execute(sa.text("UPDATE projects SET calendar_id = :c").bindparams(sa.bindparam("c", type_=sa.Uuid())), {"c": cal})
    bind.execute(sa.text("UPDATE projects SET status = 'DRAFT' WHERE status = 'Planned'"))
    for (pid,) in bind.execute(sa.text("SELECT id FROM projects")).fetchall():
        bind.execute(sa.text("INSERT INTO project_workspaces (id, project_id) VALUES (:i, :p)").bindparams(sa.bindparam("i", type_=sa.Uuid()), sa.bindparam("p", type_=sa.Uuid())), {"i": uuid.uuid4(), "p": _u(pid)})
    for pid, lid in bind.execute(sa.text("SELECT DISTINCT project_id, location_id FROM project_sites")).fetchall():
        bind.execute(sa.text("INSERT INTO project_locations (id, project_id, location_id) VALUES (:i, :p, :l)").bindparams(*(sa.bindparam(k, type_=sa.Uuid()) for k in ("i", "p", "l"))),
                     {"i": uuid.uuid4(), "p": _u(pid), "l": _u(lid)})


def downgrade() -> None:
    op.execute("UPDATE projects SET status = 'Planned' WHERE status = 'DRAFT'")
    for t in ("project_workspaces", "project_locations", "calendar_holidays"):
        op.drop_table(t)
    with op.batch_alter_table("projects") as b:
        b.drop_index("ix_projects_calendar_id")
        b.drop_constraint("fk_projects_created_by_users", type_="foreignkey")
        b.drop_constraint("fk_projects_primary_location_id_locations", type_="foreignkey")
        b.drop_constraint("fk_projects_calendar_id_calendars", type_="foreignkey")
        for c in ("review_notes", "needs_review", "created_by", "version", "primary_location_id", "calendar_id"):
            b.drop_column(c)
    op.drop_table("calendar_weekly_offs")
    op.drop_table("calendars")
