"""My tasks across every project I can open: what is mine, grouped by when it is due. Read-only; it reuses the plan's rules for 'mine' and 'late'."""
import uuid
from datetime import date, timedelta
from typing import Any, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import accessible_project_ids, get_db, require
from app.core.fields import denied_records
from app.models import Project, ProjectPhase, User, WorkItemAssignee, WorkItemPerson
from app.models.canonical import WorkItem
from app.modules.planning.delays import assess

router = APIRouter()  # /my


def _bucket(eff: date | None, overdue: bool, today: date) -> str:
    if overdue:
        return "overdue"
    if eff is None:
        return "nodate"
    if eff <= today:
        return "today"
    if eff <= today + timedelta(days=7):
        return "upcoming"
    return "later"


@router.get("/tasks")
def my_tasks(include_done: bool = False, project_id: Optional[uuid.UUID] = None, as_of: Optional[date] = None, size: int = Query(500, ge=1, le=1000),
             db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    today = as_of or date.today()
    allowed = accessible_project_ids(db, user)
    # "My tasks" is only what is mine to do: I am the responsible person or an assignee. Work I merely follow (notification user) stays out of it.
    mine = or_(WorkItem.responsible_user_id == user.id,
               WorkItem.id.in_(select(WorkItemPerson.work_item_id).where(WorkItemPerson.user_id == user.id, WorkItemPerson.kind == "responsible")),
               WorkItem.id.in_(select(WorkItemAssignee.work_item_id).where(WorkItemAssignee.user_id == user.id)))
    stmt = select(WorkItem, Project).join(Project, Project.id == WorkItem.project_id).where(mine)
    if allowed is not None:
        stmt = stmt.where(WorkItem.project_id.in_(allowed))
    if project_id:
        stmt = stmt.where(WorkItem.project_id == project_id)
    if not include_done:
        stmt = stmt.where(or_(WorkItem.status_category.is_(None), WorkItem.status_category.notin_(["done", "cancelled"])))
    rows = db.execute(stmt.order_by(Project.code, WorkItem.sort_order).limit(size)).all()
    ids = [w.id for w, _ in rows]
    roles: dict[uuid.UUID, set[str]] = {i: set() for i in ids}
    if ids:
        for wid, kind in db.execute(select(WorkItemPerson.work_item_id, WorkItemPerson.kind).where(WorkItemPerson.work_item_id.in_(ids), WorkItemPerson.user_id == user.id, WorkItemPerson.kind == "responsible")):
            roles[wid].add(kind)
        for wid in db.scalars(select(WorkItemAssignee.work_item_id).where(WorkItemAssignee.work_item_id.in_(ids), WorkItemAssignee.user_id == user.id)):
            roles[wid].add("assigned")
    waiting: dict[uuid.UUID, list[str]] = {i: [] for i in ids}  # who is waiting on my task: open tasks that depend on it
    if ids:
        from app.models import WorkItemDependency

        for pred, title, cat in db.execute(select(WorkItemDependency.predecessor_id, WorkItem.title, WorkItem.status_category).join(WorkItem, WorkItem.id == WorkItemDependency.successor_id).where(WorkItemDependency.predecessor_id.in_(ids))):
            if cat not in ("done", "cancelled"):
                waiting[pred].append(title)
    phases = {p.id: p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.id.in_({w.phase_id for w, _ in rows if w.phase_id})))} if rows else {}
    hidden: dict[uuid.UUID, set[str]] = {}
    items = []
    for w, p in rows:
        if p.id not in hidden:
            hidden[p.id] = set(denied_records(user, "work_item", p.id, p.customer_id) or [])
        if str(w.id) in hidden[p.id]:
            continue
        from app.modules.planning.delays import task_grace

        a = assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category, w.actual_start, w.actual_finish, today, task_grace(w, p))
        r = roles[w.id] or {"responsible"}
        items.append({
            "id": str(w.id), "title": w.title, "kind": w.kind, "parent_id": str(w.parent_id) if w.parent_id else None,
            "project": {"id": str(p.id), "code": p.code, "name": p.name}, "phase_name": phases.get(w.phase_id),
            "status": w.status_raw, "status_category": w.status_category, "is_closed": a.closed,
            "start": a.effective_start.isoformat() if a.effective_start else None, "finish": a.effective_finish.isoformat() if a.effective_finish else None,
            "overdue": a.overdue, "days_late": a.days_late, "bucket": _bucket(a.effective_finish, a.overdue, today),
            "roles": sorted(r), "waiting": waiting.get(w.id, [])[:5], "waiting_count": len(waiting.get(w.id, [])),
        })
    order = {"overdue": 0, "today": 1, "upcoming": 2, "later": 3, "nodate": 4}
    items.sort(key=lambda i: (order[i["bucket"]], i["finish"] or "9999-12-31", i["project"]["code"], i["title"].lower()))
    counts = {k: 0 for k in order}
    for i in items:
        counts[i["bucket"]] += 1
    return {"as_of": today.isoformat(), "counts": counts, "total": len(items), "items": items}


DONE_WORDS = ("done", "complete", "completed", "closed", "approved", "signed off", "signed-off")
OPEN_WORDS = ("in progress", "in_progress", "open", "pending", "not started", "planned")


def _is_done(d: dict, st: Any) -> bool:
    return bool(d.get("_done")) or str(st or "").strip().lower() in DONE_WORDS


def _status_col(cols: list[dict]) -> dict | None:
    return next((c for c in cols if c.get("type") == "select" and "status" in f"{c['key']} {c.get('label', '')}".lower()), None)


def _done_date_col(cols: list[dict]) -> dict | None:
    flagged = next((c for c in cols if c.get("type") == "date" and c.get("done_date")), None)
    if flagged:
        return flagged
    return next((c for c in cols if c.get("type") == "date" and "actual" in f"{c['key']} {c.get('label', '')}".lower()
                 and not any(x in f"{c['key']} {c.get('label', '')}".lower() for x in ("plan", "target", "due", "start", "revised"))), None)


def set_line_done(cols: list[dict], data: dict, done: bool, today: date) -> dict:
    """What a line looks like done (or open again): the tick, the day, a done status if the grid has a status column, and today in its completion date column."""
    out = {"_done": True if done else None, "_done_on": today.isoformat() if done else None}
    sc = _status_col(cols)
    if sc is not None:
        opts = [str(o) for o in (sc.get("options") or [])]
        pick = next((o for o in opts if o.strip().lower() in DONE_WORDS), None) if done else next((o for o in opts if o.strip().lower() in OPEN_WORDS), None) or next((o for o in opts if o.strip().lower() not in DONE_WORDS), None)
        if pick:
            out[sc["key"]] = pick
    dc = _done_date_col(cols)
    if dc is not None and (not done or not data.get(dc["key"])):
        out[dc["key"]] = today.isoformat() if done else None
    return out


class DoneIn(BaseModel):
    done: bool = True
    remarks: Optional[str] = None  # closing remarks, added to the line's own remarks


@router.post("/detail-items/{row_id}/done")
def tick_detail_item(row_id: uuid.UUID, body: DoneIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Ticks a detail line done (or open again). It is the same line the project shows, so it is done there too, and the task's progress follows."""
    from app.api.plan import project_or_404
    from app.api.task_details import _after_row_change, _clean
    from fastapi import HTTPException, status
    from app.models import TaskDetailRow, TaskDetailSheet

    r = db.get(TaskDetailRow, row_id)
    s = db.get(TaskDetailSheet, r.sheet_id) if r is not None else None
    w = db.get(WorkItem, s.work_item_id) if s is not None else None
    if r is None or s is None or w is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Line not found")
    project = project_or_404(db, user, w.project_id)
    me = str(user.id)
    pcols = [c["key"] for c in (s.columns or []) if c.get("type") == "person"]
    if not (user.is_admin or any(str((r.data or {}).get(k) or "") == me for k in pcols)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This line is not assigned to you")
    before = dict(r.data or {})
    change = set_line_done(s.columns or [], before, body.done, date.today())
    if body.done and (body.remarks or "").strip():
        change["_remarks"] = (str(before.get("_remarks")) + "\n" if before.get("_remarks") else "") + body.remarks.strip()
    r.data = {**before, **_clean(s.columns, change)}
    db.flush()
    impact = _after_row_change(db, user, project, w, s, before, r.data, r.id)
    db.commit()
    return {"id": str(r.id), "done": body.done, "impact": impact}


@router.get("/detail-items")
def my_detail_items(include_done: bool = False, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Rows of the detail grids where I am picked in a person column (open ones first, by planned date)."""
    from app.api.rollup import planned_key
    from app.models import TaskDetailRow, TaskDetailSheet

    allowed = accessible_project_ids(db, user)
    stmt = select(TaskDetailSheet, WorkItem, Project).join(WorkItem, WorkItem.id == TaskDetailSheet.work_item_id).join(Project, Project.id == WorkItem.project_id)
    if allowed is not None:
        stmt = stmt.where(WorkItem.project_id.in_(allowed))
    me, out = str(user.id), []
    for s, w, p in db.execute(stmt).all():
        pcols = [c["key"] for c in (s.columns or []) if c.get("type") == "person"]
        if not pcols:
            continue
        pk = planned_key(s.columns or [])
        skey = next((c["key"] for c in s.columns if c.get("type") == "select" and "status" in f"{c['key']} {c.get('label', '')}".lower()), None)
        label = next((c["key"] for c in s.columns if c.get("type") in ("text", "longtext")), None)
        for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id)):
            d = r.data or {}
            if any(str(d.get(k) or "") == me for k in pcols):
                st = d.get(skey) if skey else None
                out.append({"row_id": str(r.id), "item": d.get(label) if label else None, "planned": d.get(pk) if pk else None, "status": st,
                            "done": _is_done(d, st), "done_on": d.get("_done_on"), "task_id": str(w.id), "task": w.title, "project": {"id": str(p.id), "code": p.code, "name": p.name}})
    out.sort(key=lambda x: (x["done"], x["planned"] or "9999"))
    shown = out if include_done else [x for x in out if not x["done"]]
    return {"items": shown[:500], "open": sum(1 for x in out if not x["done"]), "done": sum(1 for x in out if x["done"])}
