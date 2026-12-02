"""The detailed view of a task: a grid of its own (columns + rows), and the import of a tracker workbook as a master sheet."""
import io
import re
import uuid
from datetime import date, datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.plan import _apply_status, project_or_404, wi_or_404
from app.config import get_settings
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.core.fields import require_record
from app.models import ProjectPhase, TaskDetailRow, TaskDetailSheet, User
from app.models.canonical import WorkItem
from app.api.rollup import planned_key, sync_task_from_rows
from app.core.escalation import notify

router = APIRouter()
TYPES = {"text", "longtext", "date", "number", "select", "person"}  # person: a member of the project team (the value is the user id; an older plain name is kept until someone picks)
DEFAULT_COLUMNS = [
    {"key": "item", "label": "Item", "type": "text"}, {"key": "owner", "label": "Owner", "type": "text"},
    {"key": "planned", "label": "Planned date", "type": "date"}, {"key": "actual", "label": "Actual date", "type": "date"},
    {"key": "status", "label": "Status", "type": "select", "options": ["Open", "In progress", "Done", "Blocked"]}, {"key": "remarks", "label": "Remarks", "type": "longtext"},
]


class ColumnIn(BaseModel):
    key: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_]+$")
    label: str = Field(min_length=1, max_length=80)
    type: str = "text"
    options: Optional[list[str]] = Field(None, max_length=40)
    required: Optional[bool] = None  # a line cannot be added without it
    hidden: Optional[bool] = None  # kept (and its values kept) but not shown
    done_date: Optional[bool] = None  # a date column that is filled with today when a line is ticked done (any name will do)


class SheetIn(BaseModel):
    title: str = Field("Details", min_length=1, max_length=200)
    columns: list[ColumnIn] = Field(min_length=1, max_length=40)


class RowIn(BaseModel):
    data: dict[str, Any] = Field(default_factory=dict)
    after_id: Optional[uuid.UUID] = None


class RowPatch(BaseModel):
    data: dict[str, Any]


class Reorder(BaseModel):
    ids: list[uuid.UUID] = Field(max_length=5000)


def _sheet_out(s: TaskDetailSheet | None, rows: list[TaskDetailRow]) -> dict:
    files: dict = {}
    if s is not None and rows:  # how many files each line has (its Attachments column)
        from sqlalchemy.orm import object_session

        from app.models import Attachment

        db = object_session(s)
        if db is not None:
            files = dict(db.execute(select(Attachment.entity_id, func.count()).where(Attachment.entity_type == "detail_row", Attachment.entity_id.in_([r.id for r in rows])).group_by(Attachment.entity_id)).all())
    return {"exists": s is not None, "title": s.title if s else "Details", "columns": (s.columns if s else DEFAULT_COLUMNS),
            "rows": [{"id": str(r.id), "data": r.data or {}, "files": files.get(r.id, 0)} for r in rows]}


def _rows(db: Session, s: TaskDetailSheet | None) -> list[TaskDetailRow]:
    return [] if s is None else list(db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id).order_by(TaskDetailRow.sort_order, TaskDetailRow.created_at)))


def _clean(cols: list[dict], data: dict) -> dict:
    """Keeps only known columns and values that fit the column type (a bad date is refused, not stored)."""
    by = {c["key"]: c for c in cols}
    out: dict[str, Any] = {}
    for k, v in data.items():
        if k == "_remarks":  # every line has its own remarks (closing a line adds to them)
            out[k] = (str(v).strip()[:4000] or None) if v not in (None, "") else None
            continue
        if k in ("_done", "_done_on"):  # every line can be ticked done, whatever columns the grid has
            out[k] = None if v in (None, "", False) else (True if k == "_done" else date.fromisoformat(str(v)[:10]).isoformat())
            continue
        c = by.get(k)
        if c is None:
            continue
        if v in (None, ""):
            out[k] = None
            continue
        t = c.get("type", "text")
        if t == "date":
            try:
                out[k] = date.fromisoformat(str(v)[:10]).isoformat()
            except ValueError:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{c['label']}' needs a date (YYYY-MM-DD)")
        elif t == "number":
            try:
                out[k] = float(v) if "." in str(v) else int(v)
            except ValueError:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{c['label']}' needs a number")
        else:
            out[k] = str(v)[:4000 if t == "longtext" else 500]
    return out


def _guard(db: Session, user: User, pid: uuid.UUID, wid: uuid.UUID, write: bool):
    project = project_or_404(db, user, pid)
    w = wi_or_404(db, pid, wid)
    require_record(user, "work_item", wid, "edit" if write else "view", project.id, project.customer_id)
    return project, w


def _get_sheet(db: Session, wid: uuid.UUID) -> TaskDetailSheet | None:
    return db.scalar(select(TaskDetailSheet).where(TaskDetailSheet.work_item_id == wid))


def _ensure(db: Session, pid: uuid.UUID, w: WorkItem) -> TaskDetailSheet:
    s = _get_sheet(db, w.id)
    if s is None:
        s = TaskDetailSheet(work_item_id=w.id, project_id=pid, title="Details", columns=DEFAULT_COLUMNS)
        db.add(s)
        db.flush()
    return s


@router.get("/{project_id}/work-items/{wid}/details")
def get_details(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    _, w = _guard(db, user, project_id, wid, False)
    s = _get_sheet(db, wid)
    return {**_sheet_out(s, _rows(db, s)), "task": {"id": str(w.id), "title": w.title}}


@router.put("/{project_id}/work-items/{wid}/details")
def put_sheet(project_id: uuid.UUID, wid: uuid.UUID, body: SheetIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Sets the title and the columns of the grid (Admin / editor). Removing a column drops its values."""
    _, w = _guard(db, user, project_id, wid, True)
    keys = [c.key for c in body.columns]
    if len(set(keys)) != len(keys):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Column keys must be unique")
    cols = []
    for c in body.columns:
        if c.type not in TYPES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown column type '{c.type}'")
        cols.append({"key": c.key, "label": c.label.strip(), "type": c.type, **({"options": [o.strip() for o in c.options if o.strip()]} if c.type == "select" and c.options else {}),
                     **({"required": True} if c.required else {}), **({"hidden": True} if c.hidden else {}),
                     **({"done_date": True} if c.done_date and c.type == "date" and not any(x.get("done_date") for x in cols) else {})})
    s = _ensure(db, project_id, w)
    old_title, old_labels = s.title, [c["label"] for c in (s.columns or [])]
    s.title, s.columns = body.title.strip(), cols
    for r in _rows(db, s):
        r.data = {k: v for k, v in (r.data or {}).items() if k in set(keys)}
    remember_my_view(db, user, cols)
    write_audit(db, user, "update", "task_detail_sheet", w.id, before={"project_id": str(project_id), "work_item_id": str(w.id), "task": w.title, "grid": old_title, "columns": ", ".join(old_labels)},
                after={"project_id": str(project_id), "work_item_id": str(w.id), "task": w.title, "grid": s.title, "columns": ", ".join(c["label"] for c in cols)}, project_id=project_id)
    db.commit()
    return _sheet_out(s, _rows(db, s))


def remember_my_view(db: Session, user: User, cols: list[dict]) -> None:
    """Every time a person changes a grid's columns, their own detail view in the Views master follows: no 'save as view' step."""
    from app.models import ViewDef

    name = f"{user.full_name} · my view"[:120]
    v = db.scalar(select(ViewDef).where(ViewDef.kind == "detail", ViewDef.created_by == user.id, ViewDef.name == name))
    if v is None:
        v = ViewDef(kind="detail", name=name, description="Kept by itself from the last columns this person set", created_by=user.id, is_default=False)
        db.add(v)
    v.columns = [{"key": c["key"], "label": c["label"], "type": c["type"], **({"options": c["options"]} if c.get("options") else {}), "visible": not c.get("hidden"), "required": bool(c.get("required"))} for c in cols]


def _people(cols: list[dict], data: dict) -> set[str]:
    return {str(data[c["key"]]) for c in cols if c.get("type") == "person" and data.get(c["key"])}


def _label(cols: list[dict], data: dict) -> str:
    for c in cols:
        if c.get("type") in ("text", "longtext") and data.get(c["key"]):
            return str(data[c["key"]])[:120]
    return "a detail item"


def _tell_row_people(db: Session, user: User, project, w: WorkItem, cols: list[dict], before: dict, after: dict) -> None:
    """Whoever is newly picked in a person column is told (in the app and by e-mail) and finds the item under My tasks."""
    import uuid as _u

    for sid in _people(cols, after) - _people(cols, before):
        try:
            u = db.get(User, _u.UUID(sid))
        except ValueError:
            continue
        if u is None or u.id == user.id:
            continue
        notify(db, u, "assigned", f"Detail item assigned to you: {_label(cols, after)}",
               f"{user.full_name} gave you an item under '{w.title}' ({project.code}).", f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)


def _check_row_people(db: Session, user: User, project, cols: list[dict], before: dict, after: dict) -> None:
    """Someone newly picked in a person column must be on the project team and at a level the picker may hand work to (an old plain name is left alone)."""
    import uuid as _u

    from app.api.hierarchy import check_assignable, check_on_team

    ids = []
    for sid in _people(cols, after) - _people(cols, before):
        try:
            ids.append(_u.UUID(sid))
        except ValueError:
            continue
    if ids:
        check_on_team(db, project, ids)
        check_assignable(db, project, user, ids)
        from app.api.hierarchy import grant_access

        grant_access(db, project, ids, user, "given a detail line")


def tell_closed(db: Session, user: User, project, w: WorkItem, old_remarks: str | None) -> str:
    """A task that has just become Done tells its people straight away, from wherever it was closed (the plan, its form, the bulk bar, the Gantt
    or My tasks): the same people and the same headline as before, now with the closing remarks and how many files the task carries."""
    from app.models.workspace import Attachment

    note, old = (w.remarks or "").strip(), (old_remarks or "").strip()
    added = note[len(old):].strip() if old and note.startswith(old) else ("" if note == old else note)  # only what was written when closing
    files = db.scalar(select(func.count()).select_from(Attachment).where(Attachment.entity_type == "work_item", Attachment.entity_id == w.id)) or 0
    label = w.status_raw or "Done"
    body = (f"{project.code} · {w.title} is now {label}" + (f", finished {w.actual_finish:%d %b %Y}" if w.actual_finish else "") + "."
            + (f"\nRemarks: {added}" if added else "") + (f"\n{files} file{'s' if files != 1 else ''} on the task." if files else ""))
    _tell_progress(db, user, project, w, f"{user.full_name} updated '{w.title}': {label}", body)
    return added  # the closing remarks, kept on the closure record


def _tell_progress(db: Session, user: User, project, w: WorkItem, headline: str, body: str) -> None:
    """When someone reports progress, the task's other people, whoever holds its parent tasks, and the project manager hear about it."""
    from app.models import WorkItemPerson

    chain, cur = [w.id], w
    while cur.parent_id and len(chain) < 10:  # whoever holds the parent task handed this work down, so they hear too
        cur = db.get(WorkItem, cur.parent_id)
        if cur is None:
            break
        chain.append(cur.id)
    ids = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id.in_(chain))))
    if project.manager_id:
        ids.add(project.manager_id)
    ids.discard(user.id)
    for uid in ids:
        u = db.get(User, uid)
        if u is not None:
            notify(db, u, "progress", headline, body, f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)


def _shown(db: Session, cols: list[dict], data: dict) -> dict:
    """A row's values keyed by the column's label, with people as names, so the log reads like the screen."""
    import uuid as _u

    out: dict = {}
    for c in cols:
        v = (data or {}).get(c["key"])
        if v in (None, ""):
            continue
        if c.get("type") == "person":
            try:
                u = db.get(User, _u.UUID(str(v)))
                v = u.full_name if u else str(v)
            except ValueError:
                v = str(v)
        out[c["label"]] = v if isinstance(v, (int, float)) and not isinstance(v, bool) else str(v)
    return out


def audit_row(db: Session, user: User, project, w: WorkItem, s: TaskDetailSheet, action: str, before: dict | None, after: dict | None, row_id) -> None:
    """One log line per change to a detail line. Filed under the TASK (entity_id), so a task's detail history is a single lookup."""
    cols = s.columns or []
    meta = {"project_id": str(project.id), "work_item_id": str(w.id), "task": w.title, "grid": s.title, "row_id": str(row_id)}
    b = None if before is None else {**meta, "line": _label(cols, before), **_shown(db, cols, before)}
    a = None if after is None else {**meta, "line": _label(cols, after), **_shown(db, cols, after)}
    write_audit(db, user, action, "task_detail_row", w.id, before=b, after=a, project_id=project.id)


def _after_row_change(db: Session, user: User, project, w: WorkItem, s: TaskDetailSheet, before: dict, after: dict, row_id=None) -> dict | None:
    _check_row_people(db, user, project, s.columns or [], before, after)
    if not before:
        audit_row(db, user, project, w, s, "create", None, after, row_id)
    elif before != after:
        audit_row(db, user, project, w, s, "update", before, after, row_id)
    for sid in _people(s.columns or [], before) - _people(s.columns or [], after):  # taken off a line
        try:
            u = db.get(User, uuid.UUID(sid))
        except ValueError:
            continue
        if u is not None and u.id != user.id:
            notify(db, u, "assignment", f"You are no longer on a detail item: {_label(s.columns or [], before)}", f"{user.full_name} took you off an item under '{w.title}'.", f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)
    skey = next((c["key"] for c in (s.columns or []) if c.get("type") == "select" and "status" in f"{c['key']} {c.get('label', '')}".lower()), None)
    if skey and before.get(skey) != after.get(skey) and str(after.get(skey) or "").lower() in ("done", "complete", "completed", "closed"):
        _tell_progress(db, user, project, w, f"{user.full_name} finished: {_label(s.columns or [], after)}", f"Detail item under '{w.title}' ({project.code}) is now {after.get(skey)}.")
    _tell_row_people(db, user, project, w, s.columns or [], before, after)
    from app.core.progress import refresh_from_rows

    if (skey and before.get(skey) != after.get(skey)) or bool(before.get("_done")) != bool(after.get("_done")):
        refresh_from_rows(db, w)  # the task follows its lines, then its milestone follows the task
    key = planned_key(s.columns or [])
    if key and (before.get(key) != after.get(key)):
        return sync_task_from_rows(db, user, project, w, _label(s.columns or [], after))
    return None


class ApplyView(BaseModel):
    view_id: uuid.UUID


@router.post("/{project_id}/work-items/{wid}/details/apply-view")
def apply_view(project_id: uuid.UUID, wid: uuid.UUID, body: ApplyView, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Sets this task's grid columns from a detail view of the Views master. Columns the view does not name stay (hidden), so no values are lost."""
    from app.models import ViewDef

    _, w = _guard(db, user, project_id, wid, True)
    v = db.get(ViewDef, body.view_id)
    if v is None or v.kind != "detail":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "View not found")
    s = _ensure(db, project_id, w)
    cols = [{k: x[k] for k in ("key", "label", "type", "options", "done_date") if x.get(k) not in (None, False)} | ({"required": True} if x.get("required") else {}) | ({} if x.get("visible", True) else {"hidden": True}) for x in (v.columns or [])]
    names = {c["key"] for c in cols}
    cols += [{**c, "hidden": True} for c in (s.columns or []) if c["key"] not in names]
    s.columns = cols
    write_audit(db, user, "update", "task_detail_sheet", w.id, after={"project_id": str(project_id), "work_item_id": str(w.id), "task": w.title, "view": v.name}, project_id=project_id)
    db.commit()
    return _sheet_out(s, _rows(db, s))


@router.post("/{project_id}/work-items/{wid}/details/rows", status_code=status.HTTP_201_CREATED)
def add_row(project_id: uuid.UUID, wid: uuid.UUID, body: RowIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project, w = _guard(db, user, project_id, wid, True)
    s = _ensure(db, project_id, w)
    order = (db.scalar(select(func.max(TaskDetailRow.sort_order)).where(TaskDetailRow.sheet_id == s.id)) or 0) + 1
    if body.after_id:
        ref = db.get(TaskDetailRow, body.after_id)
        if ref is None or ref.sheet_id != s.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "after_id is not a row of this grid")
        for r in _rows(db, s):
            if r.sort_order > ref.sort_order:
                r.sort_order += 1
        order = ref.sort_order + 1
    data = _clean(s.columns, body.data)
    if body.data:  # a line that comes with values (the Add task form) must have every required column; an empty row is still a blank line to type into
        missing = [c["label"] for c in (s.columns or []) if c.get("required") and data.get(c["key"]) in (None, "")]
        if missing:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Fill in: " + ", ".join(missing))
    r = TaskDetailRow(sheet_id=s.id, sort_order=order, data=data)
    db.add(r)
    db.flush()
    impact = _after_row_change(db, user, project, w, s, {}, r.data or {}, r.id)
    db.commit()
    return {"id": str(r.id), "data": r.data, "impact": impact}


@router.patch("/{project_id}/work-items/{wid}/details/rows/{rid}")
def patch_row(project_id: uuid.UUID, wid: uuid.UUID, rid: uuid.UUID, body: RowPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project, w = _guard(db, user, project_id, wid, True)
    s = _get_sheet(db, wid)
    r = db.get(TaskDetailRow, rid)
    if s is None or r is None or r.sheet_id != s.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Row not found")
    before = dict(r.data or {})
    r.data = {**before, **_clean(s.columns, body.data)}
    db.flush()
    impact = _after_row_change(db, user, project, w, s, before, r.data, r.id)
    db.commit()
    return {"id": str(r.id), "data": r.data, "impact": impact}


@router.delete("/{project_id}/work-items/{wid}/details/rows/{rid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_row(project_id: uuid.UUID, wid: uuid.UUID, rid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project, w = _guard(db, user, project_id, wid, True)
    s = _get_sheet(db, wid)
    r = db.get(TaskDetailRow, rid)
    if s is None or r is None or r.sheet_id != s.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Row not found")
    audit_row(db, user, project, w, s, "delete", dict(r.data or {}), None, r.id)
    db.delete(r)
    db.commit()


@router.post("/{project_id}/work-items/{wid}/details/rows/reorder")
def reorder_rows(project_id: uuid.UUID, wid: uuid.UUID, body: Reorder, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    _guard(db, user, project_id, wid, True)
    s = _get_sheet(db, wid)
    rows = {r.id: r for r in _rows(db, s)}
    if s is None or set(body.ids) != set(rows) or len(body.ids) != len(rows):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "ids must be exactly the rows of this grid")
    for i, rid in enumerate(body.ids, 1):
        rows[rid].sort_order = i
    db.commit()
    return {"ok": True}


# ------------------------------------------------------------------------------------------ tracker workbook as a master sheet
SHEET_FOR = (  # (sheet name starts with, the master-sheet event that owns it)
    ("blue print", "business blueprint sign"), ("gap tracker", "gap tracker - proto & specs creation"), ("e2e", "end to end"),
    ("uat acc", "uat accecptence criteria receipt"), ("reports", "reports + prints consolidation"), ("integration", "integration touch"),
)
MILESTONES = (  # (event starts with, milestone name)
    ("business blueprint", "Business Blueprint"), ("gap tracker", "Gap Tracker - Proto & Specs"), ("end to end", "End to End Workflow"),
    ("functionality", "Functionality"), ("uat acceptance", "UAT Acceptance Criteria"), ("uat accecptence", "UAT Acceptance Criteria"),
    ("reports + prints", "Reports + Prints"), ("integration", "Integration"), ("uat", "UAT"),
)
SKIP_SHEETS = {"lists"}
ATTACH_WORDS = (  # for a plan that already exists: which task takes each sheet (the first task whose title has all these words)
    ("blue print", ("blue print", "sign off")), ("gap tracker", ("gaps scope document submission",)), ("e2e", ("end to end",)),
    ("uat acc", ("uat acceptance",)), ("reports", ("reports + prints sign",)), ("integration", ("integration scope submission",)),
)


def _d(v: Any) -> date | None:
    return v.date() if isinstance(v, datetime) else v if isinstance(v, date) else None


def _milestone(event: str) -> str:
    e = event.lower()
    return next((name for p, name in MILESTONES if e.startswith(p)), event)


def _col_type(values: list[Any]) -> tuple[str, list[str] | None]:
    vals = [v for v in values if v not in (None, "", "\xa0")]
    if not vals:
        return "text", None
    if sum(isinstance(v, (datetime, date)) for v in vals) >= max(1, len(vals) * 0.6):
        return "date", None
    if all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in vals):
        return "number", None
    strs = sorted({str(v).strip() for v in vals})
    if len(strs) <= 8 and len(vals) >= 4 and max(map(len, strs)) <= 30:
        return "select", strs
    return ("longtext" if max(len(str(v)) for v in vals) > 80 else "text"), None


def _read_grid(ws) -> tuple[list[dict], list[dict]] | None:
    """The header is the first row with at least two text cells that has data below it; every later row with a value is a row of the grid."""
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    head = next((i for i, r in enumerate(rows[:12]) if sum(isinstance(c, str) and c.strip() and c.strip() != "Back to Master Tracker" for c in r) >= 2 and i + 1 < len(rows)), None)
    if head is None:
        return None
    used = [j for j, c in enumerate(rows[head]) if c not in (None, "")]
    seen: dict[str, int] = {}
    cols, idx = [], []
    for n, j in enumerate(used):
        label = str(rows[head][j]).strip()[:80] or f"Column {n + 1}"
        seen[label] = seen.get(label, 0) + 1
        cols.append({"key": f"c{j}", "label": label if seen[label] == 1 else f"{label} ({seen[label]})"})
        idx.append(j)
    body = [r for r in rows[head + 1:] if any(r[j] not in (None, "", "\xa0") for j in idx if j < len(r))][:2000]
    for c, j in zip(cols, idx):
        c["type"], opts = _col_type([r[j] for r in body if j < len(r)])
        if re.search(r"responsib|spoc|assignee|owner", c["label"], re.I) and c["type"] in ("text", "select"):
            c["type"], opts = "person", None
        if opts:
            c["options"] = opts
    data = []
    for r in body:
        d = {}
        for c, j in zip(cols, idx):
            v = r[j] if j < len(r) else None
            if v in (None, "", "\xa0"):
                continue
            d[c["key"]] = (_d(v).isoformat() if c["type"] == "date" and _d(v) else v if c["type"] == "number" else str(v).strip()[:4000])
        data.append(d)
    return cols, data


def import_tracker(db: Session, user: User, project_id: uuid.UUID, content: bytes, attach_only: bool = False) -> dict:
    """attach_only: the plan is kept as it is (no new milestones or tasks, no changes to a task); the grids go onto the tasks that match."""
    import openpyxl

    wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=False)
    master = next((ws for ws in wb if ws.title.lower().startswith("master")), None)
    if master is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The workbook has no 'Master Sheet'")
    top = [list(r) for r in master.iter_rows(min_row=1, max_row=2, values_only=True)]
    if len(top) < 2:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The Master Sheet has no header rows")
    groups, current = [], None  # product name per planned/actual pair, read from the merged first row
    for j, v in enumerate(top[0]):
        current = str(v).strip() if v else current
        if j >= 3 and str(top[1][j] or "").lower().startswith("planned"):
            groups.append((current or f"Column {j}", j))
    phases = {p.name: p for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    existing = {w.title.strip().lower(): w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None)))}
    next_phase = (db.scalar(select(func.max(ProjectPhase.sort_order)).where(ProjectPhase.project_id == project_id)) or 0) + 1
    next_task = (db.scalar(select(func.max(WorkItem.sort_order)).where(WorkItem.project_id == project_id)) or 0) + 1
    made = {"milestones": 0, "tasks": 0, "sheets": 0, "rows": 0, "updated": 0}
    task_for: dict[str, WorkItem] = {}
    for r in master.iter_rows(min_row=3, values_only=True):
        event = str(r[0] or "").strip()
        if not event:
            continue
        w = existing.get(event.lower())
        if attach_only and w is None:
            continue
        ms = _milestone(event)
        ph = phases.get(ms)
        if ph is None and not attach_only:
            ph = ProjectPhase(project_id=project_id, name=ms, sort_order=next_phase)
            db.add(ph)
            db.flush()
            phases[ms] = ph
            next_phase += 1
            made["milestones"] += 1
        pairs = [(name, _d(r[j]) if j < len(r) else None, _d(r[j + 1]) if j + 1 < len(r) else None) for name, j in groups]
        plans = [p for _, p, _ in pairs if p]
        acts = [a for _, p, a in pairs if p and a]
        fresh = w is None
        if fresh:
            w = WorkItem(project_id=project_id, match_key="", sort_order=next_task, phase_id=ph.id, title=event, kind="task")
            db.add(w)
            next_task += 1
            made["tasks"] += 1
        else:
            made["updated"] += 1
        if not attach_only:
            w.responsible_party = str(r[1]).strip() if r[1] else w.responsible_party
            w.owner_name = str(r[2]).strip() if len(r) > 2 and r[2] else w.owner_name
            if plans:
                w.planned_start, w.planned_finish = min(plans), max(plans)
            done = bool(plans) and len(acts) == len(plans)
            w.actual_finish = max(acts) if done else None
            _apply_status(db, w, "done" if done else "in_progress" if acts else "not_started")
        db.flush()
        task_for[event.lower()] = w
        # the default detailed view of a task is its schedule per product; a sheet of the workbook replaces it
        s = _get_sheet(db, w.id)
        if s is None:
            s = TaskDetailSheet(work_item_id=w.id, project_id=project_id, title="Schedule by product", columns=[
                {"key": "product", "label": "Product", "type": "text"}, {"key": "planned", "label": "Planned date", "type": "date"}, {"key": "actual", "label": "Actual date", "type": "date"},
                {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}])
            db.add(s)
            db.flush()
            for i, (name, p, a) in enumerate(pairs, 1):
                if p or a:
                    db.add(TaskDetailRow(sheet_id=s.id, sort_order=i, data={"product": name, "planned": p.isoformat() if p else None, "actual": a.isoformat() if a else None, "status": "Done" if a else "Open"}))
            made["sheets"] += 1
    for ws in wb:
        key = ws.title.lower()
        if ws is master or key in SKIP_SHEETS:
            continue
        owner = next((ev for p, ev in SHEET_FOR if key.startswith(p)), None)
        if attach_only:
            words = next((ws_ for p, ws_ in ATTACH_WORDS if key.startswith(p)), None)
            ordered = sorted(existing.values(), key=lambda t: t.sort_order or 0)
            w = next((t for t in ordered if words and all(x in t.title.lower() for x in words)), None)
        else:
            w = next((t for ev, t in task_for.items() if owner and ev.startswith(owner)), None)
        grid = _read_grid(ws)
        if w is None or grid is None:
            continue
        cols, data = grid
        s = _get_sheet(db, w.id)
        if s is None:
            s = TaskDetailSheet(work_item_id=w.id, project_id=project_id, title=ws.title, columns=cols)
            db.add(s)
            made["sheets"] += 1
        else:
            s.title, s.columns = ws.title, cols
            for old in _rows(db, s):
                db.delete(old)
        db.flush()
        for i, d in enumerate(data, 1):
            db.add(TaskDetailRow(sheet_id=s.id, sort_order=i, data=d))
        made["rows"] += len(data)
    write_audit(db, user, "import", "project", project_id, after=made)
    db.commit()
    return made


@router.post("/{project_id}/tracker-import")
async def tracker_import(project_id: uuid.UUID, attach_only: bool = False, file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(require("projects:write", "imports:commit"))):
    """Reads a tracker workbook: each Master Sheet row becomes a task under a milestone, and each other sheet becomes the detailed grid of its task."""
    project_or_404(db, user, project_id)
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if not data or len(data) > limit:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is empty or too large")
    if not (file.filename or "").lower().endswith((".xlsx", ".xlsm")):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Upload an .xlsx workbook")
    try:
        return import_tracker(db, user, project_id, data, attach_only)
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001
        db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Could not read the workbook: {e}") from e


# ------------------------------------------------------------------------------------------ people update their OWN work
# A person who is given a task (or a line of a detail grid) may report progress on it even when their role cannot edit the plan.
# They cannot move dates directly, re-assign, or touch anything that is not theirs.
class MyWorkIn(BaseModel):
    status: Optional[str] = Field(None, max_length=30)
    percent_complete: Optional[int] = Field(None, ge=0, le=100)
    remarks: Optional[str] = Field(None, max_length=4000)
    reason: Optional[str] = Field(None, max_length=1000)  # why: required when the status is blocked


def _mine(db: Session, user: User, w: WorkItem) -> bool:
    from app.models import WorkItemAssignee, WorkItemPerson

    if w.responsible_user_id == user.id:
        return True
    return db.scalar(select(WorkItemPerson.id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.user_id == user.id, WorkItemPerson.kind == "responsible")) is not None or \
        db.scalar(select(WorkItemAssignee.work_item_id).where(WorkItemAssignee.work_item_id == w.id, WorkItemAssignee.user_id == user.id)) is not None


@router.patch("/{project_id}/my-work/{wid}")
def update_my_task(project_id: uuid.UUID, wid: uuid.UUID, body: MyWorkIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Status, progress and remarks on a task that is mine."""
    from app.api.plan import WorkItemPatch, patch_work_item

    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    if not _mine(db, user, w):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This task is not assigned to you")
    data = body.model_dump(exclude_none=True)
    reason = (data.pop("reason", None) or "").strip()
    if data.get("status") == "blocked":
        if len(reason) < 3:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Say what is blocking you (a few words)")
        data["remarks"] = (w.remarks + "\n" if w.remarks else "") + f"Blocked: {reason}"
    if data.get("status") == "done" and data.get("remarks") and w.remarks:  # closing remarks are added to what was said before, not instead of it
        data["remarks"] = w.remarks + "\n" + data["remarks"]
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send a status, a percentage or remarks")
    was = w.status_category
    out = patch_work_item(project.id, wid, WorkItemPatch(**data), db, user)
    db.refresh(w)
    if w.status_category != was and w.status_category in ("in_progress", "blocked"):  # Done is told by the save itself (tell_closed), from every screen
        head = f"{user.full_name} is blocked on '{w.title}'" if w.status_category == "blocked" else f"{user.full_name} updated '{w.title}': {w.status_raw or w.status_category}"
        _tell_progress(db, user, project, w, head, f"{project.code} · {w.title} is now {w.status_raw or w.status_category}." + (f" Reason: {reason}." if reason else "") + (f" Note: {data['remarks']}" if data.get("remarks") and not reason else ""))
        db.commit()
    return out


@router.patch("/{project_id}/my-work/{wid}/rows/{rid}")
def update_my_row(project_id: uuid.UUID, wid: uuid.UUID, rid: uuid.UUID, body: RowPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Fill in a detail line that names me in a person column. I can update its values, but not re-assign it."""
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    s = _get_sheet(db, wid)
    r = db.get(TaskDetailRow, rid)
    if s is None or r is None or r.sheet_id != s.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Row not found")
    pcols = [c["key"] for c in (s.columns or []) if c.get("type") == "person"]
    if not any(str((r.data or {}).get(k) or "") == str(user.id) for k in pcols):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This line is not assigned to you")
    if any(k in pcols for k in body.data):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot change who a line is assigned to")
    before = dict(r.data or {})
    r.data = {**before, **_clean(s.columns, body.data)}
    db.flush()
    impact = _after_row_change(db, user, project, w, s, before, r.data, r.id)
    db.commit()
    return {"id": str(r.id), "data": r.data, "impact": impact}
