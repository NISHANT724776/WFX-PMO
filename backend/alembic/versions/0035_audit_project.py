"""audit log: the project each row belongs to

Revision ID: 0035
Revises: 0034
Create Date: 2026-12-15 09:00:00.000000

One nullable column and an index, then the existing rows are filled in (from the project named in the row, or the record it is about).
Rollback: `alembic downgrade 0034`.
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.orm import Session

revision = "0035"
down_revision = "0034"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = {c["name"] for c in sa.inspect(bind).get_columns("audit_logs")}
    if "project_id" not in cols:
        op.add_column("audit_logs", sa.Column("project_id", sa.Uuid(), nullable=True))
        op.create_index("ix_audit_logs_project_id", "audit_logs", ["project_id"])
        op.create_index("ix_audit_project_at", "audit_logs", ["project_id", "at"])
    from app.core.audit_project import project_of

    db = Session(bind=bind)
    t = sa.table("audit_logs", sa.column("id", sa.Uuid()), sa.column("entity_type", sa.String()), sa.column("entity_id", sa.String()), sa.column("before", sa.JSON()), sa.column("after", sa.JSON()), sa.column("project_id", sa.Uuid()))
    rows = db.execute(sa.select(t.c.id, t.c.entity_type, t.c.entity_id, t.c.before, t.c.after).where(t.c.project_id.is_(None))).all()
    for rid, et, eid, before, after in rows:
        pid = project_of(db, et, eid, before, after)
        if pid is not None:
            db.execute(sa.update(t).where(t.c.id == rid).values(project_id=pid))
    db.flush()


def downgrade() -> None:
    op.drop_index("ix_audit_project_at", "audit_logs")
    op.drop_index("ix_audit_logs_project_id", "audit_logs")
    with op.batch_alter_table("audit_logs") as b:
        b.drop_column("project_id")
