"""Records stay in the trash for 30 days after deletion, then they are removed for good."""
import uuid
from datetime import timedelta

from sqlalchemy import select

from app.api.lifecycle import purge_expired_trash
from app.db.base import utcnow
from app.db.session import SessionLocal
from app.models.canonical import WorkItem
from test_phase2 import get, setup_project
from test_phase3 import new_item

API = "/api/v1"


def test_trash_older_than_30_days_is_purged_and_younger_is_kept(client, admin):
    pid, _ = setup_project(client, admin)
    old = new_item(client, admin, pid, title="Old")
    child = new_item(client, admin, pid, title="Old child", parent_id=old["id"])
    fresh = new_item(client, admin, pid, title="Fresh")
    for t in (old, fresh):
        assert client.delete(f"{API}/projects/{pid}/work-items/{t['id']}", headers=admin).status_code == 204
    with SessionLocal() as db:
        for rid in (old["id"], child["id"]):
            db.get(WorkItem, uuid.UUID(rid), execution_options={"lifecycle": "all"}).deleted_at = utcnow() - timedelta(days=31)
        fresh_row = db.get(WorkItem, uuid.UUID(fresh["id"]), execution_options={"lifecycle": "all"})
        fresh_row.deleted_at = utcnow() - timedelta(days=29)
        db.commit()
        gone = purge_expired_trash(db)
        db.commit()
    assert gone.get("work_item") == 1  # the parent; its sub-task goes with it
    with SessionLocal() as db:
        left = {w.title for w in db.scalars(select(WorkItem).where(WorkItem.project_id == uuid.UUID(pid)).execution_options(lifecycle="all"))}
    assert "Old" not in left and "Old child" not in left and "Fresh" in left
