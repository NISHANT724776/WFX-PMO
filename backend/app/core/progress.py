"""Progress flows up and order is respected: detail lines -> task -> milestone, and a task cannot be completed before the tasks it waits for.

- A task with a detail grid is done when every line with a status is done; it is in progress when some are; reopening a line reopens the task.
- A milestone (or any parent task) follows its children the same way.
- Marking a task done while something it waits for is still open is refused, with the names of what is open.
Done always fills the actual dates (see plan.sync_done), and reopening clears the finish."""
import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import TaskDetailRow, TaskDetailSheet
from app.models.canonical import WorkItem, WorkItemDependency

DONE_WORDS = ("done", "complete", "completed", "closed", "approved", "passed", "deployed", "signed")
_OPEN = ("done", "cancelled")


def _set(db: Session, w: WorkItem, category: str) -> bool:
    """Move an item to the first status of a category. Returns True if it changed."""
    from app.api.plan import _status_in, sync_done

    if w.status_category == category:
        return False
    was_done = w.status_category == "done"
    sc = _status_in(db, "work_item", category)
    if sc is None:
        return False
    w.status_raw, w.status_category = sc.label, sc.category
    sync_done(db, w, "work_item", True, False, was_done, w.revised_start or w.planned_start)
    return True


def _from_children(db: Session, p: WorkItem, cats: list[str | None]) -> bool:
    if not cats:
        return False
    live = [c for c in cats if c != "cancelled"]
    if live and all(c == "done" for c in live):
        return _set(db, p, "done")
    if any(c in ("done", "in_progress", "blocked") for c in live):
        if p.status_category in (None, "not_started", "done"):
            return _set(db, p, "in_progress")
        return False
    if p.status_category in ("done", "in_progress") and all(c in (None, "not_started") for c in live):
        return _set(db, p, "not_started")
    return False


def refresh_parents(db: Session, w: WorkItem) -> None:
    """After an item changed: walk up its parents (task -> milestone -> ...) and bring each in line with its children."""
    seen: set[uuid.UUID] = set()
    cur = w
    while cur.parent_id and cur.parent_id not in seen:
        seen.add(cur.parent_id)
        p = db.get(WorkItem, cur.parent_id)
        if p is None:
            return
        db.flush()
        kids = db.scalars(select(WorkItem.status_category).where(WorkItem.parent_id == p.id)).all()
        if not _from_children(db, p, list(kids)):
            return
        cur = p


def refresh_from_rows(db: Session, w: WorkItem) -> None:
    """After a line of the task's detail grid changed: the task follows its lines, then its parents follow the task."""
    s = db.scalar(select(TaskDetailSheet).where(TaskDetailSheet.work_item_id == w.id))
    if s is None:
        return
    skey = next((c["key"] for c in (s.columns or []) if c.get("type") == "select" and "status" in f"{c['key']} {c.get('label', '')}".lower()), None)
    cats: list[str] = []
    for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id)):
        d = r.data or {}
        v = str(d.get(skey) or "").strip().lower() if skey else ""
        if d.get("_done") or v.startswith(DONE_WORDS):
            cats.append("done")  # ticked done, or a status that means done
        elif v.startswith(("in ", "partial", "review", "under", "pending", "open")):
            cats.append("in_progress")
        elif v or not skey:
            cats.append("not_started")
    if not cats:
        return
    if _from_children(db, w, cats):
        refresh_parents(db, w)


def check_predecessors(db: Session, w: WorkItem) -> None:
    """Refuse to complete a task while a task it waits for is still open."""
    rows = db.execute(select(WorkItem.title, WorkItem.status_category).join(WorkItemDependency, WorkItemDependency.predecessor_id == WorkItem.id).where(WorkItemDependency.successor_id == w.id)).all()
    open_ = [t for t, c in rows if c not in _OPEN]
    if open_:
        db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"It waits for {', '.join(repr(t) for t in open_[:3])}{' and more' if len(open_) > 3 else ''}. Finish that first.")
