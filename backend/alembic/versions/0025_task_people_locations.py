"""several responsible people, notification users and locations on a task

Revision ID: 0025
Revises: 0024
Create Date: 2026-12-05 09:00:00.000000

Two new tables. Existing single values (responsible_user_id, notification_user_id, location_id) are copied in, so nothing is lost; the old
columns stay and mirror the first entry for the older screens. Rollback: `alembic downgrade 0024`.
"""
import uuid

import sqlalchemy as sa
from alembic import op

revision = "0025"
down_revision = "0024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    people = op.create_table("work_item_people", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False),
                             sa.Column("kind", sa.String(12), nullable=False), sa.Column("position", sa.Integer(), nullable=False, server_default="0"), sa.PrimaryKeyConstraint("id"),
                             sa.UniqueConstraint("work_item_id", "user_id", "kind"), sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"),
                             sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"))
    op.create_index("ix_work_item_people_work_item_id", "work_item_people", ["work_item_id"])
    op.create_index("ix_work_item_people_user_id", "work_item_people", ["user_id"])
    locs = op.create_table("work_item_locations", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("work_item_id", sa.Uuid(), nullable=False), sa.Column("location_id", sa.Uuid(), nullable=False),
                           sa.PrimaryKeyConstraint("id"), sa.UniqueConstraint("work_item_id", "location_id"), sa.ForeignKeyConstraint(["work_item_id"], ["work_items.id"], ondelete="CASCADE"),
                           sa.ForeignKeyConstraint(["location_id"], ["locations.id"], ondelete="CASCADE"))
    op.create_index("ix_work_item_locations_work_item_id", "work_item_locations", ["work_item_id"])
    op.create_index("ix_work_item_locations_location_id", "work_item_locations", ["location_id"])
    bind = op.get_bind()
    wi = sa.table("work_items", sa.column("id", sa.Uuid()), sa.column("responsible_user_id", sa.Uuid()), sa.column("notification_user_id", sa.Uuid()), sa.column("location_id", sa.Uuid()))
    for r in bind.execute(sa.select(wi.c.id, wi.c.responsible_user_id, wi.c.notification_user_id, wi.c.location_id)).all():
        if r.responsible_user_id:
            bind.execute(people.insert().values(id=uuid.uuid4(), work_item_id=r.id, user_id=r.responsible_user_id, kind="responsible", position=0))
        if r.notification_user_id:
            bind.execute(people.insert().values(id=uuid.uuid4(), work_item_id=r.id, user_id=r.notification_user_id, kind="notification", position=0))
        if r.location_id:
            bind.execute(locs.insert().values(id=uuid.uuid4(), work_item_id=r.id, location_id=r.location_id))


def downgrade() -> None:
    op.drop_table("work_item_locations")
    op.drop_table("work_item_people")
