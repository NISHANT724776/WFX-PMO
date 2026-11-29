"""Detail rows feed the consolidated view: a task's dates follow the planned dates in its grid, and follow-on tasks shift with it.

Who may revise dates is unchanged (the project manager). When the person editing a row is the PM and may approve, the task moves at once and the
tasks that depend on it are pushed later if they would now start too early. Anyone else files a normal date revision for the PM to approve."""
import uuid
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import RevisionIn, _snap_dates, create_revision, may_revise
from app.core.audit import write_audit
from app.core.escalation import notify
from app.models import Project, TaskDetailRow, TaskDetailSheet, User, WorkItemPerson
from app.models.canonical import DateRevision, WorkItem, WorkItemDependency
from app.modules.planning.graph import current_range


def planned_key(cols: list[dict]) -> str | None:
    """The grid's 'planned date' column: the first date column whose key or label says plan(ned)/target/due."""
    dates = [c for c in cols if c.get("type") == "date"]
    for c in dates:
        if any(w in f"{c['key']} {c.get('label', '')}".lower() for w in ("plan", "target", "due")):
            return c["key"]
    return None


def row_dates(db: Session, w: WorkItem) -> list:
    s = db.scalar(select(TaskDetailSheet).where(TaskDetailSheet.work_item_id == w.id))
    if s is None:
        return []
    key = planned_key(s.columns or [])
    if key is None:
        return []
    from datetime import date

    out = []
    for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id)):
        v = (r.data or {}).get(key)
        if v:
            try:
                out.append(date.fromisoformat(str(v)[:10]))
            except ValueError:
                pass
    return out


def _open_same(db: Session, w: WorkItem, field: str, new_date) -> bool:
    return db.scalar(select(DateRevision.id).where(DateRevision.entity_id == w.id, DateRevision.field == field, DateRevision.new_date == new_date, DateRevision.status == "proposed")) is not None


def _move(db: Session, user: User, project: Project, w: WorkItem, changes: list[tuple[str, object]], reason: str, approve: bool) -> bool:
    """Files the revisions (finish first when moving later, start first when moving earlier). True when they were applied."""
    cur_s, cur_f = current_range(w)
    later = any(f == "planned_finish" and cur_f and d > cur_f for f, d in changes)
    for f, d in sorted(changes, key=lambda c: (c[0] != "planned_finish") if later else (c[0] != "planned_start")):
        if _open_same(db, w, f, d):
            continue
        if may_revise(user, project):
            create_revision(db, user, project, "work_item", w, RevisionIn(field=f, new_date=d, reason=reason, approve=approve))
        else:  # not the PM: ask, do not move
            db.add(DateRevision(project_id=project.id, entity_type="work_item", entity_id=w.id, field=f, old_date=cur_f if f == "planned_finish" else cur_s,
                                new_date=d, reason=reason, status="proposed", requested_by=user.id, requested_by_email=user.email))
    return approve and may_revise(user, project)


def push_followers(db: Session, user: User, project: Project, w: WorkItem, moved: list[dict], seen: set | None = None) -> None:
    """Finish-to-start: a follower that would now start before this task finishes (plus lag) is pushed later, keeping its length."""
    seen = seen if seen is not None else set()
    seen.add(w.id)
    _, f = current_range(w)
    if f is None:
        return
    for d in db.scalars(select(WorkItemDependency).where(WorkItemDependency.predecessor_id == w.id)):
        sc = db.get(WorkItem, d.successor_id)
        if sc is None or sc.id in seen or sc.status_category in ("done", "cancelled"):
            continue
        s, e = current_range(sc)
        need = f + timedelta(days=d.lag_days or 0)
        if s is None or s >= need:
            continue
        shift = need - s
        ns = _snap_dates(db, project, d=s + shift)[0]["d"]
        ne = _snap_dates(db, project, d=(e + (ns - s)) if e else ns)[0]["d"]
        why = f"Follows '{w.title}', which now finishes {f.isoformat()}"
        for fld, val in (("planned_finish", ne), ("planned_start", ns)):  # later: finish first keeps the range valid
            if val and val != (current_range(sc)[1] if fld == "planned_finish" else current_range(sc)[0]):
                create_revision(db, user, project, "work_item", sc, RevisionIn(field=fld, new_date=val, reason=why, approve=True))
        moved.append({"id": str(sc.id), "title": sc.title, "start": ns.isoformat(), "finish": ne.isoformat() if ne else None})
        for uid in set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == sc.id, WorkItemPerson.kind == "responsible"))):
            u = db.get(User, uid)
            if u is not None and u.id != user.id:
                notify(db, u, "date_moved", f"'{sc.title}' moved to {ns:%d %b} – {ne:%d %b}" if ne else f"'{sc.title}' moved", why + ".", f"/projects/{project.id}?tab=Plan&task={sc.id}", project.id, sc.id)
        push_followers(db, user, project, sc, moved, seen)


def sync_task_from_rows(db: Session, user: User, project: Project, w: WorkItem, why: str) -> dict | None:
    """Brings the task's dates in line with its grid. None when there is nothing to change."""
    dts = row_dates(db, w)
    if not dts or w.kind == "milestone":
        return None
    cur_s, cur_f = current_range(w)
    new_f = _snap_dates(db, project, d=max(dts))[0]["d"]
    new_s = _snap_dates(db, project, d=min(dts))[0]["d"]
    changes = []
    if new_f != cur_f:
        changes.append(("planned_finish", new_f))
    if cur_s is None or new_s < cur_s:
        changes.append(("planned_start", new_s))
    if cur_s and new_f < cur_s:  # every row is before the task starts: move the start with it
        changes = [("planned_start", new_s), ("planned_finish", new_f)]
    if not changes:
        return None
    approve = "plan:approve" in user.permission_codes and (project.date_rule or "pm_applies") != "always_request"  # the project can ask that every change goes for approval
    applied = _move(db, user, project, w, changes, f"Detail rows changed: {why}", approve)
    moved: list[dict] = []
    if applied:
        push_followers(db, user, project, w, moved)
        write_audit(db, user, "update", "work_item", w.id, after={"dates_from_details": {f: d.isoformat() for f, d in changes}, "followers_moved": len(moved)})
    return {"applied": applied, "proposed": not applied, "changes": [{"field": f, "to": d.isoformat()} for f, d in changes], "moved": moved,
            "start": (current_range(w)[0].isoformat() if current_range(w)[0] else None), "finish": (current_range(w)[1].isoformat() if current_range(w)[1] else None)}
