"""Project plan: tasks/milestones, date revisions, dependencies, phase->product assignment."""
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import func, inspect, or_, select, update
from sqlalchemy.orm import Session

from app.core.lifecycle import move
from app.core.fields import check_writable, denied_records, field_modes, mask, require_record
from app.core.audit import row_to_dict, write_audit
from app.core.deps import ensure_project_access, get_db, require
from app.models import Attachment, Location, Product, Project, ProjectLocation, ProjectPhase, StatusConfig, User, WorkItemAssignee, WorkItemLocation, WorkItemPerson
from app.models.canonical import (
    BrdRequirement, DateRevision, DeliveryItem, DependencyItem, GapSpecification, WorkItem, WorkItemDependency,
)
from app.models.workspace import IntegrationItem, ReportItem
from app.modules.planning.delays import task_grace, assess
from app.modules.planning.graph import analyse, current_range

router = APIRouter()
HIDE = {"raw_values", "match_key"}
ENTITY_FIELDS = {  # entity -> field -> (baseline column, revised column)
    "work_item": {"planned_start": ("planned_start", "revised_start"), "planned_finish": ("planned_finish", "revised_finish")},
    "dependency_item": {"target_date": ("original_target_date", "revised_target_date")},
    "delivery_item": {"delivery_target_date": ("delivery_target_date", "revised_target_date")},
    "gap_specification": {"target_date": ("target_date", "revised_target_date")},
    "brd_requirement": {"target_date": ("target_date", "revised_target_date")},
    "integration_item": {"target_date": ("target_date", "revised_target_date")},
    "report_item": {"target_date": ("target_date", "revised_target_date")},
}


def norm(s: Any) -> str:
    return " ".join(str(s or "").split()).lower()


def project_or_404(db: Session, user: User, pid: uuid.UUID) -> Project:
    ensure_project_access(db, user, pid)
    p = db.get(Project, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return p


def wi_or_404(db: Session, pid: uuid.UUID, wid: uuid.UUID) -> WorkItem:
    w = db.get(WorkItem, wid)
    if w is None or w.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work item not found")
    return w


def wi_out(w: WorkItem, project: Project, as_of: date, phases: dict[uuid.UUID, str] | None = None, users: dict[uuid.UUID, str] | None = None) -> dict:
    d = {c.key: getattr(w, c.key) for c in inspect(w).mapper.column_attrs if c.key not in HIDE}
    a = assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category,
               w.actual_start, w.actual_finish, as_of, task_grace(w, project))
    d.update(responsible_user_name=(users or {}).get(w.responsible_user_id), notification_user_name=(users or {}).get(w.notification_user_id),
             effective_start=a.effective_start, effective_finish=a.effective_finish, is_overdue=a.overdue,
             is_start_delayed=a.start_delayed, days_late=a.days_late, slippage_days=a.slippage_days, is_closed=a.closed,
             phase_name=(phases or {}).get(w.phase_id),
             percent_mismatch=w.percent_complete is not None and ((w.percent_complete < 100 and a.closed) or (w.percent_complete == 100 and not a.closed)))
    return jsonable_encoder(d)


def _status(db: Session, entity: str, code: str) -> StatusConfig:
    sc = db.scalar(select(StatusConfig).where(StatusConfig.entity_type == entity, StatusConfig.code == code))
    if sc is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown status '{code}' for {entity}")
    return sc


def _check_refs(db: Session, project: Project, data: dict) -> None:
    if data.get("phase_id"):
        ph = db.get(ProjectPhase, data["phase_id"])
        if ph is None or ph.project_id != project.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Phase does not belong to this project")
    if data.get("product_id"):
        if db.get(Product, data["product_id"]) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown product")
        mine = {x.product_id for x in project.products}
        if mine and data["product_id"] not in mine:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "This product is not on the project. Add it to the project first.")
    if data.get("location_id") and db.get(Location, data["location_id"]) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown location")
    if data.get("parent_id"):
        par = db.get(WorkItem, data["parent_id"])
        if par is None or par.project_id != project.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Parent does not belong to this project")


def _normalise_lists(data: dict) -> None:
    """The older single-value fields become one-item lists, so every caller ends up in the same code path."""
    for single, many in (("responsible_user_id", "responsible_user_ids"), ("notification_user_id", "notification_user_ids"), ("location_id", "location_ids")):
        if single in data and data.get(many) is None:
            data[many] = [data[single]] if data[single] else []
        data.pop(single, None)


def set_people(db: Session, w: WorkItem, kind: str, ids: list[uuid.UUID], notify_by: User | None = None, project: Project | None = None) -> None:
    before = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == kind)))
    db.query(WorkItemPerson).filter(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == kind).delete()
    db.flush()
    for i, uid in enumerate(dict.fromkeys(ids)):
        db.add(WorkItemPerson(work_item_id=w.id, user_id=uid, kind=kind, position=i))
    first = next(iter(dict.fromkeys(ids)), None)
    if kind == "responsible":
        w.responsible_user_id = first  # the older column mirrors the first person
    else:
        w.notification_user_id = first
    proj = project or db.get(Project, w.project_id)
    if proj is not None and ids:  # being given work means being able to open the project it is in
        from app.api.hierarchy import grant_access

        grant_access(db, proj, list(dict.fromkeys(ids)), notify_by, f"given the task '{w.title}'")
    if notify_by is not None and project is not None:
        _tell_assigned(db, w, kind, [u for u in dict.fromkeys(ids) if u not in before and u != notify_by.id], notify_by, project)
        _tell_removed(db, w, kind, [u for u in before if u not in set(ids) and u != notify_by.id], notify_by, project)


def _tell_removed(db: Session, w: WorkItem, kind: str, gone: list[uuid.UUID], by: User, project: Project) -> None:
    """Someone taken off a task is told, so they stop expecting it."""
    from app.core.escalation import notify

    for uid in gone:
        u = db.get(User, uid)
        if u is not None:
            what = "responsible for" if kind == "responsible" else "a notification user of"
            notify(db, u, "assignment", f"You are no longer {what}: {w.title}", f"{by.full_name or by.email} took you off this task ({project.name}).", f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)


def _tell_assigned(db: Session, w: WorkItem, kind: str, new_ids: list[uuid.UUID], by: User, project: Project) -> None:
    """Someone newly put on a task (responsible or notification user) gets an in-app notification and an e-mail."""
    if not new_ids:
        return
    from app.core.escalation import notify

    phase = db.get(ProjectPhase, w.phase_id).name if w.phase_id else None
    when = ", ".join(f"{lbl} {d:%d %b %Y}" for lbl, d in (("starts", w.planned_start), ("due", w.revised_finish or w.planned_finish)) if d)
    link = f"/projects/{project.id}?tab=Plan&task={w.id}"
    for uid in new_ids:
        u = db.get(User, uid)
        if u is None:
            continue
        if kind == "responsible":
            title, lead = f"Task assigned to you: {w.title}", f"{by.full_name or by.email} assigned you as responsible for this task."
        else:
            title, lead = f"You will be notified about: {w.title}", f"{by.full_name or by.email} added you as a notification user for this task."
        body = "\n".join(x for x in (lead, f"Project: {project.name}", f"Milestone: {phase}" if phase else "", f"Task: {w.title}", when.capitalize() if when else "") if x)
        notify(db, u, "assignment", title, body, link, project.id, w.id)


def set_locations(db: Session, w: WorkItem, ids: list[uuid.UUID]) -> None:
    db.query(WorkItemLocation).filter(WorkItemLocation.work_item_id == w.id).delete()
    db.flush()
    ids = list(dict.fromkeys(ids))
    for lid in ids:
        db.add(WorkItemLocation(work_item_id=w.id, location_id=lid))
    names = [n for n in db.scalars(select(Location.name).where(Location.id.in_(ids)))] if ids else []
    w.location_id = ids[0] if ids else None
    w.location_label = ", ".join(sorted(names)) or None  # the older screens read the text


def enrich(db: Session, rows: list[WorkItem]) -> dict[uuid.UUID, dict]:
    """Responsible people, notification users, locations and attachment counts for a batch of tasks (a handful of queries, whatever the size)."""
    ids = [w.id for w in rows]
    out = {i: {"responsible_users": [], "notification_users": [], "locations": [], "attachment_count": 0, "detail_rows": 0} for i in ids}
    if not ids:
        return out
    for wid, kind, uid, name in db.execute(select(WorkItemPerson.work_item_id, WorkItemPerson.kind, User.id, User.full_name).join(User, User.id == WorkItemPerson.user_id)
                                           .where(WorkItemPerson.work_item_id.in_(ids)).order_by(WorkItemPerson.position)).all():
        out[wid]["responsible_users" if kind == "responsible" else "notification_users"].append({"id": str(uid), "full_name": name})
    for wid, lid, name in db.execute(select(WorkItemLocation.work_item_id, Location.id, Location.name).join(Location, Location.id == WorkItemLocation.location_id)
                                     .where(WorkItemLocation.work_item_id.in_(ids)).order_by(Location.name)).all():
        out[wid]["locations"].append({"id": str(lid), "name": name})
    for eid, n in db.execute(select(Attachment.entity_id, func.count()).where(Attachment.entity_type == "work_item", Attachment.entity_id.in_(ids)).group_by(Attachment.entity_id)).all():
        out[eid]["attachment_count"] = n
    from app.models import TaskDetailRow, TaskDetailSheet

    for wid, n in db.execute(select(TaskDetailSheet.work_item_id, func.count(TaskDetailRow.id)).join(TaskDetailRow, TaskDetailRow.sheet_id == TaskDetailSheet.id)
                             .where(TaskDetailSheet.work_item_id.in_(ids)).group_by(TaskDetailSheet.work_item_id)).all():
        out[wid]["detail_rows"] = n
    from app.core.effort import task_efforts

    project = db.get(Project, rows[0].project_id)
    for wid, e in task_efforts(db, project, rows).items():  # planned, actual (from logged time), remaining, forecast and earned man-days
        out[wid]["effort"] = e
    return out


def _check_plan_users(db: Session, project: Project, actor: User, data: dict, w: WorkItem | None) -> None:
    """Responsible must be someone the actor may hand work to (unless unchanged); the notification user only has to be on the team."""
    from app.api.hierarchy import check_assignable, check_on_team

    _normalise_lists(data)
    if data.get("responsible_user_ids"):
        have = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible"))) if w is not None else set()
        new = [u for u in data["responsible_user_ids"] if u not in have]  # people already responsible may stay
        check_on_team(db, project, data["responsible_user_ids"])
        check_assignable(db, project, actor, new)
    if data.get("notification_user_ids"):
        check_on_team(db, project, data["notification_user_ids"])
    if data.get("location_ids"):
        mine = set(db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == project.id)))
        found = set(db.scalars(select(Location.id).where(Location.id.in_(data["location_ids"]))))
        if found != set(data["location_ids"]):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown location")
        if mine and not set(data["location_ids"]) <= mine:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose locations of this project. Add the location to the project first.")


def _snap_dates(db: Session, project: Project, **dates) -> tuple[dict, list[dict]]:
    """Moves each given date off weekly offs and holidays (project calendar + its locations' holiday calendars). Returns the new dates and what moved."""
    from app.api.calendars import project_workcal, snap_to_working_day

    cal = project_workcal(db, project)
    out, moved = {}, []
    for k, v in dates.items():
        out[k], adj = snap_to_working_day(v, cal)
        if adj:
            moved.append({"field": k, **adj})
    return out, moved


def may_revise(user: User, project: Project) -> bool:
    """Dates are revised by the project manager: an Admin, the project owner, or someone whose designation is COO, VP, AVP, AM, PM, Product manager or Product owner (or the older PMO Lead)."""
    return user.is_admin or user.id == project.manager_id or (user.designation or "").strip().lower() in ("coo", "vp", "avp", "am", "pm", "product manager", "product owner", "pmo lead")


def _require_revisor(user: User, project: Project) -> None:
    if not may_revise(user, project):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the project manager can revise dates")


# ------------------------------------------------------------------ list / read
@router.get("/{project_id}/work-items")
def list_work_items(
    project_id: uuid.UUID, q: str | None = None, status_category: str | None = None, phase_id: uuid.UUID | None = None,
    product_id: uuid.UUID | None = None, include_unassigned: bool = True, kind: str | None = None, parent_id: uuid.UUID | None = None, mine: bool = False,
    overdue: bool | None = None, due_from: date | None = None, due_to: date | None = None, as_of: date | None = None,
    page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db), user: User = Depends(require("projects:read")),
):
    project = project_or_404(db, user, project_id)
    as_of = as_of or date.today()
    stmt = select(WorkItem).where(WorkItem.project_id == project_id)
    if q:
        stmt = stmt.where(WorkItem.title.ilike(f"%{q}%"))
    if status_category:
        stmt = stmt.where(WorkItem.status_category == status_category)
    if phase_id:
        stmt = stmt.where(WorkItem.phase_id == phase_id)
    if kind:
        stmt = stmt.where(WorkItem.kind == kind)
    if parent_id:
        stmt = stmt.where(WorkItem.parent_id == parent_id)
    if mine:  # my work: I am responsible, a notification user, or assigned (owner or helper)
        stmt = stmt.where(or_(WorkItem.responsible_user_id == user.id, WorkItem.notification_user_id == user.id,
                              WorkItem.id.in_(select(WorkItemPerson.work_item_id).where(WorkItemPerson.user_id == user.id)),
                              WorkItem.id.in_(select(WorkItemAssignee.work_item_id).where(WorkItemAssignee.user_id == user.id))))
    if product_id:  # product view = tasks tagged with it, plus (optionally) project-wide tasks
        cond = WorkItem.product_id == product_id
        stmt = stmt.where(or_(cond, WorkItem.product_id.is_(None)) if include_unassigned else cond)
    if due_from or due_to:  # effective finish in range
        eff = func.coalesce(WorkItem.revised_finish, WorkItem.planned_finish)
        if due_from:
            stmt = stmt.where(eff >= due_from)
        if due_to:
            stmt = stmt.where(eff <= due_to)
    rows = db.scalars(stmt.order_by(WorkItem.sort_order, WorkItem.id)).all()
    hidden_ids = denied_records(user, "work_item", project.id, project.customer_id)
    if hidden_ids:
        rows = [w for w in rows if str(w.id) not in hidden_ids]
    phases = {p.id: p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    uids = {x for w in rows for x in (w.responsible_user_id, w.notification_user_id) if x}
    unames = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(uids)))} if uids else {}
    items = [wi_out(w, project, as_of, phases, unames) for w in rows]
    _, nodes = analyse(rows, db.scalars(select(WorkItemDependency).where(WorkItemDependency.project_id == project_id)).all(), as_of, project.delay_grace_days or 0)
    proposed = set(db.scalars(select(DateRevision.entity_id).where(DateRevision.project_id == project_id, DateRevision.entity_type == "work_item", DateRevision.status == "proposed")))
    from app.api.hierarchy import assignees_map

    amap = assignees_map(db, [w.id for w in rows])
    extra = enrich(db, rows)
    for i, w in zip(items, rows):
        i.update(is_critical_milestone=nodes[w.id]["critical_milestone"], blocked_by_late=nodes[w.id]["blocked_by_late"], has_pending_revision=w.id in proposed,
                 assignees=amap.get(w.id, []), **extra[w.id])
    if overdue is not None:  # derived flag: filtered after computing (plans are hundreds of rows)
        items = [i for i in items if (i["is_overdue"] or i["is_start_delayed"]) == overdue]
    modes = _modes(user, project)
    if "hidden" in modes.values():
        items = [mask(i, modes) for i in items]
    total = len(items)
    return {"items": items[(page - 1) * size : page * size], "total": total, "page": page, "size": size,
            "as_of": as_of.isoformat(), "grace_days": project.delay_grace_days or 0, "can_revise": may_revise(user, project)}


@router.get("/{project_id}/work-items/{wid}")
def get_work_item(project_id: uuid.UUID, wid: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db),
                  user: User = Depends(require("projects:read"))):
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    require_record(user, "work_item", wid, "view", project.id, project.customer_id)
    phases = {p.id: p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    names = {i.id: i.title for i in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id))}
    deps = db.scalars(select(WorkItemDependency).where(or_(WorkItemDependency.successor_id == wid, WorkItemDependency.predecessor_id == wid))).all()
    uids = [x for x in (w.responsible_user_id, w.notification_user_id) if x]
    unames = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(uids)))} if uids else {}
    out = wi_out(w, project, as_of or date.today(), phases, unames)
    out["predecessors"] = [{"id": d.id, "work_item_id": d.predecessor_id, "title": names.get(d.predecessor_id), "type": d.dep_type, "lag_days": d.lag_days}
                           for d in deps if d.successor_id == wid]
    out["successors"] = [{"id": d.id, "work_item_id": d.successor_id, "title": names.get(d.successor_id), "type": d.dep_type, "lag_days": d.lag_days}
                         for d in deps if d.predecessor_id == wid]
    out["revisions"] = revisions_out(db, "work_item", wid)
    from app.api.records import records_linked_to_task

    out["linked_records"] = records_linked_to_task(db, project_id, wid)  # delivery, UAT, pending and other records tied to this task
    from app.api.hierarchy import assignees_map

    out["assignees"] = assignees_map(db, [wid]).get(wid, [])
    out.update(enrich(db, [w])[wid])
    return mask(out, _modes(user, project))


# ------------------------------------------------------------------ create / edit / delete
class WorkItemCreate(BaseModel):
    title: str = Field(min_length=1, max_length=1000)
    kind: str = Field("task", pattern="^(task|milestone)$")
    phase_id: Optional[uuid.UUID] = None
    parent_id: Optional[uuid.UUID] = None
    product_id: Optional[uuid.UUID] = None
    responsible_party: Optional[str] = Field(None, max_length=100)
    owner_name: Optional[str] = Field(None, max_length=150)
    responsible_user_id: Optional[uuid.UUID] = None
    notification_user_id: Optional[uuid.UUID] = None
    responsible_user_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    notification_user_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    location_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    after_id: Optional[uuid.UUID] = None  # put the new item right below this one
    location_label: Optional[str] = Field(None, max_length=200)
    location_id: Optional[uuid.UUID] = None
    delivery_mode: Optional[str] = Field(None, pattern="^(onsite|online)$")
    planned_start: Optional[date] = None
    planned_finish: Optional[date] = None
    status: str = "not_started"
    remarks: Optional[str] = None
    resource_allocation: Optional[str] = Field(None, max_length=100)
    dependencies_text: Optional[str] = None
    effort_planned_md: Optional[float] = Field(None, ge=0, le=100000)
    effort_remaining_md: Optional[float] = Field(None, ge=0, le=100000)
    effort_counts: Optional[int] = Field(None, ge=0, le=1)  # 1 counts, 0 does not, null = by the rule (customer-side tasks do not)


def merge_extra(project: Project, old: dict | None, new: dict) -> dict:
    """Keeps only the project's own plan columns, checks each value against its type, and drops cleared ones."""
    cols = {c["key"]: c for c in (project.plan_columns or [])}
    out = dict(old or {})
    for k, v in new.items():
        c = cols.get(k)
        if c is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{k}' is not a column of this plan")
        if v in (None, ""):
            out.pop(k, None)
            continue
        t = c.get("type", "text")
        if t == "number":
            try:
                v = float(v) if "." in str(v) else int(v)
            except ValueError:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{c['label']}' needs a number")
        elif t == "date":
            try:
                v = date.fromisoformat(str(v)[:10]).isoformat()
            except ValueError:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{c['label']}' needs a date")
        elif t == "select" and str(v) not in (c.get("options") or []):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{v}' is not a choice of '{c['label']}'")
        else:
            v = str(v)[:1000]
        out[k] = v
    return out


class PlanColumnIn(BaseModel):
    key: Optional[str] = Field(None, max_length=40)
    label: str = Field(min_length=1, max_length=60)
    type: str = Field("text", pattern="^(text|number|date|select)$")
    options: Optional[list[str]] = Field(None, max_length=40)


class PlanLayoutIn(BaseModel):
    labels: dict[str, str] = Field(default_factory=dict)  # built-in column -> the name this project gives it
    hidden: list[str] = Field(default=[], max_length=30)  # built-in columns this project does not use


class PlanColumnsIn(BaseModel):
    columns: list[PlanColumnIn] = Field(max_length=20)
    layout: Optional[PlanLayoutIn] = None


@router.get("/{project_id}/plan-columns")
def get_plan_columns(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    return {"columns": p.plan_columns or [], "layout": p.plan_layout or {"labels": {}, "hidden": []}}


@router.put("/{project_id}/plan-columns")
def put_plan_columns(project_id: uuid.UUID, body: PlanColumnsIn, db: Session = Depends(get_db), user: User = Depends(require("plan_columns.configure"))):
    """The plan's task-level columns: the ones the project adds (a removed one's values are dropped from the tasks) and the built-in ones it renames or hides.
    Only people who hold Plan columns: Configure (PMO, Project Managers, APMs by default) may change them."""
    import re

    project = project_or_404(db, user, project_id)
    cols, seen = [], set()
    for c in body.columns:
        key = c.key or "x_" + (re.sub(r"[^a-z0-9]+", "_", c.label.strip().lower()).strip("_")[:30] or "col")
        while key in seen:
            key += "_2"
        seen.add(key)
        if c.label.strip().lower() in {x["label"].lower() for x in cols}:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"There is already a column called {c.label.strip()}")
        cols.append({"key": key, "label": c.label.strip(), "type": c.type, **({"options": [o.strip() for o in c.options if o.strip()]} if c.type == "select" and c.options else {})})
    gone = {c["key"] for c in (project.plan_columns or [])} - seen
    if gone:
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project.id, WorkItem.extra.is_not(None))):
            if any(k in (w.extra or {}) for k in gone):
                w.extra = {k: v for k, v in (w.extra or {}).items() if k not in gone}
    before = project.plan_columns
    project.plan_columns = cols
    if body.layout is not None:
        project.plan_layout = {"labels": {k: v.strip()[:60] for k, v in body.layout.labels.items() if v.strip() and v.strip() != k}, "hidden": sorted(set(body.layout.hidden))}
    write_audit(db, user, "update", "project", project.id, before={"plan_columns": before}, after={"plan_columns": cols, "plan_layout": project.plan_layout}, project_id=project.id)
    db.commit()
    return {"columns": cols, "layout": project.plan_layout or {"labels": {}, "hidden": []}}


class WorkItemPatch(BaseModel):
    """planned_start/planned_finish are deliberately absent: the baseline is changed only through a date revision."""

    title: Optional[str] = Field(None, min_length=1, max_length=1000)
    kind: Optional[str] = Field(None, pattern="^(task|milestone)$")
    phase_id: Optional[uuid.UUID] = None
    parent_id: Optional[uuid.UUID] = None
    product_id: Optional[uuid.UUID] = None
    responsible_party: Optional[str] = Field(None, max_length=100)
    owner_name: Optional[str] = Field(None, max_length=150)
    responsible_user_id: Optional[uuid.UUID] = None
    notification_user_id: Optional[uuid.UUID] = None
    responsible_user_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    notification_user_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    location_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    location_label: Optional[str] = Field(None, max_length=200)
    location_id: Optional[uuid.UUID] = None
    delivery_mode: Optional[str] = Field(None, pattern="^(onsite|online)$")
    actual_start: Optional[date] = None
    actual_finish: Optional[date] = None
    percent_complete: Optional[int] = Field(None, ge=0, le=100)
    status: Optional[str] = None
    remarks: Optional[str] = None
    resource_allocation: Optional[str] = Field(None, max_length=100)
    dependencies_text: Optional[str] = None
    effort_planned_md: Optional[float] = Field(None, ge=0, le=100000)
    effort_remaining_md: Optional[float] = Field(None, ge=0, le=100000)
    effort_counts: Optional[int] = Field(None, ge=0, le=1)  # 1 counts, 0 does not, null = by the rule (customer-side tasks do not)
    extra: Optional[dict[str, Any]] = None  # values of the project's own plan columns; merged, a null clears one
    model_config = {"extra": "forbid"}


def _apply_status_generic(db: Session, obj: Any, entity: str, code: str) -> None:
    sc = _status(db, entity, code)
    obj.status_raw, obj.status_category = sc.label, sc.category


def _status_in(db: Session, entity: str, category: str) -> StatusConfig | None:
    return db.scalar(select(StatusConfig).where(StatusConfig.entity_type == entity, StatusConfig.category == category).order_by(StatusConfig.sort_order).limit(1))


def sync_done(db: Session, obj: Any, entity: str, changed_status: bool, finish_sent: bool, was_done: bool, start_floor: date | None = None) -> None:
    """Done and the actual dates go together. Marking it done fills the actual finish (today) and, if empty, the actual start; reopening clears the finish.
    Typing an actual finish marks it done; clearing the finish takes it off done. Works for plan tasks and for any item with status_category and actual dates."""
    today = date.today()
    if changed_status:
        if obj.status_category == "done":
            obj.actual_finish = obj.actual_finish or today
            obj.actual_start = obj.actual_start or (start_floor if start_floor and start_floor <= today else today)
        elif was_done and not finish_sent:
            obj.actual_finish = None
    elif finish_sent:
        if obj.actual_finish and obj.status_category != "done":
            sc = _status_in(db, entity, "done")
            if sc:
                obj.status_raw, obj.status_category = sc.label, sc.category
            obj.actual_start = obj.actual_start or (start_floor if start_floor and start_floor <= today else min(obj.actual_finish, today))
        elif not obj.actual_finish and obj.status_category == "done":
            sc = _status_in(db, entity, "in_progress" if obj.actual_start else "not_started")
            if sc:
                obj.status_raw, obj.status_category = sc.label, sc.category


def _apply_status(db: Session, w: WorkItem, code: str) -> None:
    _apply_status_generic(db, w, "work_item", code)


@router.post("/{project_id}/work-items", status_code=status.HTTP_201_CREATED)
def create_work_item(project_id: uuid.UUID, body: WorkItemCreate, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    data = body.model_dump()
    check_writable({k: v for k, v in data.items() if v not in (None, "", "task")}, _modes(user, project))
    if data["planned_start"] and data["planned_finish"] and data["planned_finish"] < data["planned_start"]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "planned_finish is before planned_start")
    _check_refs(db, project, data)
    _check_plan_users(db, project, user, data, None)
    snapped, adjustments = _snap_dates(db, project, planned_start=data.get("planned_start"), planned_finish=data.get("planned_finish"))
    data.update(snapped)  # a task never starts or finishes on a weekend or a holiday
    code = data.pop("status")
    lists = {k: data.pop(k) for k in ("responsible_user_ids", "notification_user_ids", "location_ids") if data.get(k) is not None}
    for k in ("responsible_user_ids", "notification_user_ids", "location_ids"):
        data.pop(k, None)
    after_id = data.pop("after_id", None)
    last = db.scalar(select(func.max(WorkItem.sort_order)).where(WorkItem.project_id == project_id)) or 0
    order = last + 1
    if after_id:  # right below an existing item: the ones after it move down by one
        ref = db.get(WorkItem, after_id)
        if ref is None or ref.project_id != project_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "after_id is not an item of this project")
        db.execute(update(WorkItem).where(WorkItem.project_id == project_id, WorkItem.sort_order > ref.sort_order).values(sort_order=WorkItem.sort_order + 1))
        order = ref.sort_order + 1
    w = WorkItem(project_id=project_id, match_key="", sort_order=order, **data)
    _apply_status(db, w, code)
    db.add(w)
    db.flush()
    if "responsible_user_ids" in lists:
        set_people(db, w, "responsible", lists["responsible_user_ids"], user, project)
    if "notification_user_ids" in lists:
        set_people(db, w, "notification", lists["notification_user_ids"], user, project)
    if "location_ids" in lists:
        set_locations(db, w, lists["location_ids"])
    write_audit(db, user, "create", "work_item", w.id, after=row_to_dict(w))
    from app.core.automation import run_rules

    run_rules(db, project, w, None, user, "task_created")
    db.commit()
    out = wi_out(w, project, date.today())
    out.update(enrich(db, [w])[w.id], assignees=[])
    out = mask(out, _modes(user, project))
    out["date_adjustments"] = adjustments
    return out


@router.patch("/{project_id}/work-items/{wid}")
def patch_work_item(project_id: uuid.UUID, wid: uuid.UUID, body: WorkItemPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    require_record(user, "work_item", wid, "edit", project.id, project.customer_id)
    data = body.model_dump(exclude_unset=True)
    check_writable(data, _modes(user, project))
    _check_refs(db, project, data)
    _check_plan_users(db, project, user, data, w)
    if data.get("parent_id") == wid:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "An item cannot be its own parent")
    before = row_to_dict(w)
    code = data.pop("status", None)
    lists = {k: data.pop(k) for k in ("responsible_user_ids", "notification_user_ids", "location_ids") if k in data}
    data.pop("after_id", None)
    if "extra" in data:
        w.extra = merge_extra(project, w.extra, data.pop("extra") or {})
    for k, v in data.items():
        setattr(w, k, v)
    was_done, prev_status = w.status_category == "done", w.status_raw
    if code:
        _apply_status(db, w, code)
    sync_done(db, w, "work_item", bool(code) and w.status_raw != prev_status, "actual_finish" in data, was_done, w.revised_start or w.planned_start)
    from app.core.progress import check_predecessors, refresh_parents

    if w.status_category == "done" and not was_done:
        check_predecessors(db, w)  # refused (and nothing saved) while something it waits for is still open
    refresh_parents(db, w)
    if lists.get("responsible_user_ids") is not None:
        set_people(db, w, "responsible", lists["responsible_user_ids"], user, project)
    if lists.get("notification_user_ids") is not None:
        set_people(db, w, "notification", lists["notification_user_ids"], user, project)
    if lists.get("location_ids") is not None:
        set_locations(db, w, lists["location_ids"])
    if w.actual_start and w.actual_finish and w.actual_finish < w.actual_start:
        db.rollback()
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "actual_finish is before actual_start")
    write_audit(db, user, "update", "work_item", w.id, before=before, after=row_to_dict(w))
    from app.core.automation import run_rules

    run_rules(db, project, w, before, user, "status_changed")
    if w.status_category == "done" and not was_done and w.kind != "milestone":  # just closed: its people hear at once, whichever screen closed it
        from app.api.task_details import tell_closed
        from app.core.kpis import record_closure

        record_closure(db, user, project, w, tell_closed(db, user, project, w, before.get("remarks")))  # people told, and the closure kept for the KPIs
    db.commit()
    from app.api.hierarchy import assignees_map

    out = wi_out(w, project, date.today())
    out.update(enrich(db, [w])[w.id], assignees=assignees_map(db, [w.id]).get(w.id, []))
    return mask(out, _modes(user, project))


@router.post("/{project_id}/work-items/{wid}/copy", status_code=status.HTTP_201_CREATED)
def copy_work_item(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Copy below: a new task right under this one with the same fields, people and locations. It starts Not Started with no actual dates and no revisions."""
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    require_record(user, "work_item", wid, "view", project.id, project.customer_id)
    db.execute(update(WorkItem).where(WorkItem.project_id == project_id, WorkItem.sort_order > w.sort_order).values(sort_order=WorkItem.sort_order + 1))
    c = WorkItem(project_id=project_id, match_key="", sort_order=w.sort_order + 1, title=f"{w.title} (copy)"[:1000], kind=w.kind, phase_id=w.phase_id, parent_id=w.parent_id, product_id=w.product_id,
                 responsible_party=w.responsible_party, delivery_mode=w.delivery_mode, planned_start=w.planned_start, planned_finish=w.planned_finish, remarks=w.remarks,
                 resource_allocation=w.resource_allocation, owner_name=w.owner_name)
    _apply_status(db, c, "not_started")
    db.add(c)
    db.flush()
    set_people(db, c, "responsible", list(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible").order_by(WorkItemPerson.position))))
    set_people(db, c, "notification", list(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "notification").order_by(WorkItemPerson.position))))
    set_locations(db, c, list(db.scalars(select(WorkItemLocation.location_id).where(WorkItemLocation.work_item_id == w.id))))
    for a in db.scalars(select(WorkItemAssignee).where(WorkItemAssignee.work_item_id == w.id)):
        db.add(WorkItemAssignee(work_item_id=c.id, user_id=a.user_id, role=a.role))
    write_audit(db, user, "create", "work_item", c.id, after={**row_to_dict(c), "copied_from": str(w.id)})
    db.commit()
    from app.api.hierarchy import assignees_map

    out = wi_out(c, project, date.today())
    out.update(enrich(db, [c])[c.id], assignees=assignees_map(db, [c.id]).get(c.id, []))
    return mask(out, _modes(user, project))


class ReorderIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=2, max_length=500)  # the items in the order they should now appear


@router.post("/{project_id}/work-items/reorder")
def reorder_work_items(project_id: uuid.UUID, body: ReorderIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Puts the given items (siblings, for example the sub-tasks of one task) in the given order. They keep occupying the same slots among all the items."""
    project_or_404(db, user, project_id)
    rows = {w.id: w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.id.in_(body.ids)))}
    if set(rows) != set(body.ids) or len(set(body.ids)) != len(body.ids):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Every id must be a different item of this project")
    parents = {w.parent_id for w in rows.values()}
    if len(parents) != 1:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only items with the same parent can be reordered together")
    slots = sorted(w.sort_order for w in rows.values())
    if len(set(slots)) != len(slots):
        slots = [slots[0] + i for i in range(len(slots))]
    for wid, slot in zip(body.ids, slots):
        rows[wid].sort_order = slot
    write_audit(db, user, "update", "work_item", body.ids[0], after={"reordered": [str(i) for i in body.ids]})
    db.commit()
    return {"ids": [str(i) for i in body.ids]}


@router.delete("/{project_id}/work-items/{wid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_work_item(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    require_record(user, "work_item", wid, "delete", project.id, project.customer_id)
    move(db, user, "work_item", w, "delete")  # to the trash, with its sub-tasks; restorable
    db.commit()


# ------------------------------------------------------------------ date revisions (shared by work items and pending items)
def revisions_out(db: Session, entity: str, eid: uuid.UUID) -> list[dict]:
    rows = db.scalars(select(DateRevision).where(DateRevision.entity_type == entity, DateRevision.entity_id == eid).order_by(DateRevision.requested_at, DateRevision.id)).all()
    return [_rev_out(r) for r in rows]


def _rev_out(r: DateRevision) -> dict:
    return jsonable_encoder({c.key: getattr(r, c.key) for c in inspect(r).mapper.column_attrs if c.key not in ("requested_by", "decided_by")})


class RevisionIn(BaseModel):
    field: str
    new_date: date
    reason: str = Field(min_length=3, max_length=1000)
    approve: bool = False


def current_date(obj: Any, entity: str, field: str) -> date | None:
    base, rev = ENTITY_FIELDS[entity][field]
    return getattr(obj, rev) or getattr(obj, base)


def create_revision(db: Session, user: User, project: Project, entity: str, obj: Any, body: RevisionIn) -> DateRevision:
    _require_revisor(user, project)
    body.new_date = _snap_dates(db, project, d=body.new_date)[0]["d"]  # a revised date also lands on a working day
    if body.field not in ENTITY_FIELDS[entity]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"field must be one of {sorted(ENTITY_FIELDS[entity])}")
    if body.approve and "plan:approve" not in user.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: plan:approve")
    old = current_date(obj, entity, body.field)
    if old == body.new_date:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "New date equals the current date")
    rev = DateRevision(project_id=project.id, entity_type=entity, entity_id=obj.id, field=body.field, old_date=old, new_date=body.new_date,
                       reason=body.reason.strip(), status="proposed", requested_by=user.id, requested_by_email=user.email)
    db.add(rev)
    db.flush()
    write_audit(db, user, "create", "date_revision", rev.id, after=row_to_dict(rev))
    if body.approve:
        decide(db, user, entity, obj, rev, True)
    return rev


def decide(db: Session, user: User, entity: str, obj: Any, rev: DateRevision, approve: bool) -> None:
    if rev.status != "proposed":
        raise HTTPException(status.HTTP_409_CONFLICT, f"Revision is already {rev.status}")
    if approve:
        _, revcol = ENTITY_FIELDS[entity][rev.field]
        if entity == "work_item":  # keep the resulting range sane
            s = rev.new_date if rev.field == "planned_start" else (obj.revised_start or obj.planned_start)
            f = rev.new_date if rev.field == "planned_finish" else (obj.revised_finish or obj.planned_finish)
            if s and f and f < s:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That date would put the finish before the start")
        before = {"planned_finish": obj.planned_finish.isoformat() if getattr(obj, "planned_finish", None) else None, "revised_finish": obj.revised_finish.isoformat() if getattr(obj, "revised_finish", None) else None} if entity == "work_item" else None
        setattr(obj, revcol, rev.new_date)
        if before is not None and rev.field == "planned_finish":  # a finish date that moves later can trigger the project's rules
            from app.core.automation import run_rules

            proj = db.get(Project, obj.project_id)
            if proj is not None:
                run_rules(db, proj, obj, before, user, "finish_moved_later")
    rev.status = "approved" if approve else "rejected"
    rev.decided_by, rev.decided_by_email, rev.decided_at = user.id, user.email, datetime.now(timezone.utc)
    write_audit(db, user, "approve_revision" if approve else "reject_revision", "date_revision", rev.id, after={"status": rev.status, "new_date": str(rev.new_date)})


@router.post("/{project_id}/work-items/{wid}/revisions", status_code=status.HTTP_201_CREATED)
def add_revision(project_id: uuid.UUID, wid: uuid.UUID, body: RevisionIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    create_revision(db, user, project, "work_item", w, body)
    db.commit()
    return revisions_out(db, "work_item", wid)


class Decision(BaseModel):
    approve: bool


@router.post("/{project_id}/revisions/{rid}/decision")
def decide_revision(project_id: uuid.UUID, rid: uuid.UUID, body: Decision, db: Session = Depends(get_db), user: User = Depends(require("plan:approve"))):
    project_or_404(db, user, project_id)
    rev = db.get(DateRevision, rid)
    if rev is None or rev.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Revision not found")
    model = {"work_item": WorkItem, "dependency_item": DependencyItem, "delivery_item": DeliveryItem, "gap_specification": GapSpecification, "brd_requirement": BrdRequirement,
             "integration_item": IntegrationItem, "report_item": ReportItem}.get(rev.entity_type)
    obj = db.get(model, rev.entity_id) if model else None
    if obj is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Record no longer exists")
    decide(db, user, rev.entity_type, obj, rev, body.approve)
    db.commit()
    return revisions_out(db, rev.entity_type, rev.entity_id)


@router.get("/{project_id}/revisions")
def list_revisions(project_id: uuid.UUID, status_: str | None = Query(None, alias="status"), db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    stmt = select(DateRevision).where(DateRevision.project_id == project_id)
    if status_:
        stmt = stmt.where(DateRevision.status == status_)
    return [_rev_out(r) for r in db.scalars(stmt.order_by(DateRevision.requested_at.desc()).limit(200)).all()]


# ------------------------------------------------------------------ dependencies
class DepIn(BaseModel):
    predecessor_id: uuid.UUID
    lag_days: int = Field(0, ge=-365, le=365)


def _reaches(db: Session, start: uuid.UUID, target: uuid.UUID) -> bool:
    seen, stack = set(), [start]
    while stack:
        cur = stack.pop()
        if cur == target:
            return True
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(db.scalars(select(WorkItemDependency.successor_id).where(WorkItemDependency.predecessor_id == cur)))
    return False


def add_dep(db: Session, user: User, project_id: uuid.UUID, pred: uuid.UUID, succ: uuid.UUID, lag: int = 0) -> WorkItemDependency:
    if pred == succ:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "An item cannot depend on itself")
    wi_or_404(db, project_id, pred)
    wi_or_404(db, project_id, succ)
    if db.scalar(select(WorkItemDependency.id).where(WorkItemDependency.predecessor_id == pred, WorkItemDependency.successor_id == succ)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Dependency already exists")
    if _reaches(db, succ, pred):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That dependency would create a loop")
    d = WorkItemDependency(project_id=project_id, predecessor_id=pred, successor_id=succ, lag_days=lag)
    db.add(d)
    db.flush()
    write_audit(db, user, "create", "work_item_dependency", d.id, after=row_to_dict(d))
    return d


@router.post("/{project_id}/work-items/{wid}/dependencies", status_code=status.HTTP_201_CREATED)
def add_dependency(project_id: uuid.UUID, wid: uuid.UUID, body: DepIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    add_dep(db, user, project_id, body.predecessor_id, wid, body.lag_days)
    pred, succ = wi_or_404(db, project_id, body.predecessor_id), wi_or_404(db, project_id, wid)
    pf, ss = current_range(pred)[1], current_range(succ)[0]
    warnings = []
    if pf and ss and (ss - pf).days - body.lag_days < 0:
        warnings.append(f"'{succ.title}' starts {(pf - ss).days + body.lag_days} day(s) before '{pred.title}' finishes; adjust one of the dates")
    db.commit()
    return {"ok": True, "warnings": warnings}


@router.delete("/{project_id}/dependencies/{dep_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_dependency(project_id: uuid.UUID, dep_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    d = db.get(WorkItemDependency, dep_id)
    if d is None or d.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dependency not found")
    write_audit(db, user, "delete", "work_item_dependency", d.id, before=row_to_dict(d))
    db.delete(d)
    db.commit()


@router.get("/{project_id}/dependencies")
def list_dependencies(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    project = project_or_404(db, user, project_id)
    items = db.scalars(select(WorkItem).where(WorkItem.project_id == project_id)).all()  # archived/trashed tasks drop out of the chart
    deps = [d for d in db.scalars(select(WorkItemDependency).where(WorkItemDependency.project_id == project_id)) if d.predecessor_id in {i.id for i in items} and d.successor_id in {i.id for i in items}]
    links, _ = analyse(items, deps, as_of or date.today(), project.delay_grace_days or 0)
    return [{"id": d.id, "predecessor_id": d.predecessor_id, "successor_id": d.successor_id, "type": d.dep_type, "lag_days": d.lag_days, **links[d.id]} for d in deps]


@router.get("/{project_id}/dependency-suggestions")
def dependency_suggestions(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The plan's free-text 'Dependencies' column, matched to tasks ONLY on an exact title. Suggestions, never applied automatically."""
    project_or_404(db, user, project_id)
    items = db.scalars(select(WorkItem).where(WorkItem.project_id == project_id)).all()
    by_title: dict[str, list[WorkItem]] = {}
    for i in items:
        by_title.setdefault(norm(i.title), []).append(i)
    phases = {norm(p.name) for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    linked = {(d.predecessor_id, d.successor_id) for d in db.scalars(select(WorkItemDependency).where(WorkItemDependency.project_id == project_id))}
    out = []
    for i in items:
        if not i.dependencies_text:
            continue
        text = i.dependencies_text
        parts = [text] + ([p for p in text.replace("\n", ";").split(";") if p.strip()] if (";" in text or "\n" in text) else [])
        matches, phase_refs, seen = [], [], set()
        for part in parts:
            key = norm(part)
            for m in by_title.get(key, []):
                if m.id != i.id and m.id not in seen and (m.id, i.id) not in linked:
                    seen.add(m.id)
                    matches.append({"id": m.id, "title": m.title})
            if key in phases and part.strip() not in phase_refs:
                phase_refs.append(part.strip())
        out.append({"work_item_id": i.id, "title": i.title, "text": text, "matches": matches, "phase_refs": phase_refs,
                    "unambiguous": len(matches) == 1 and len(by_title[norm(matches[0]["title"])]) == 1})
    return out


class BulkDeps(BaseModel):
    pairs: list[dict[str, uuid.UUID]]


@router.post("/{project_id}/dependencies/bulk")
def bulk_dependencies(project_id: uuid.UUID, body: BulkDeps, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    created, skipped = 0, []
    for pair in body.pairs:
        try:
            add_dep(db, user, project_id, pair["predecessor_id"], pair["successor_id"])
            created += 1
        except HTTPException as e:
            skipped.append({"predecessor_id": str(pair["predecessor_id"]), "successor_id": str(pair["successor_id"]), "reason": e.detail})
    db.commit()
    return {"created": created, "skipped": skipped}


# ------------------------------------------------------------------ phase -> product (explicit user action)
class AssignProduct(BaseModel):
    product_id: Optional[uuid.UUID] = None


@router.post("/{project_id}/phases/{phase_id}/assign-product")
def assign_phase_product(project_id: uuid.UUID, phase_id: uuid.UUID, body: AssignProduct, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Tags every task of a phase with a product (or clears it). Plans carry no product column, so this is a deliberate choice."""
    project_or_404(db, user, project_id)
    ph = db.get(ProjectPhase, phase_id)
    if ph is None or ph.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Phase not found")
    if body.product_id and db.get(Product, body.product_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown product")
    items = db.scalars(select(WorkItem).where(WorkItem.phase_id == phase_id)).all()
    for w in items:
        w.product_id = body.product_id
    write_audit(db, user, "update", "project_phase", phase_id, after={"assign_product": str(body.product_id) if body.product_id else None, "tasks": len(items)})
    db.commit()
    return {"updated": len(items)}


# ------------------------------------------------------------------ reschedule (drag / resize on the Gantt)
class RescheduleIn(BaseModel):
    start: Optional[date] = None
    finish: Optional[date] = None
    reason: str = Field(min_length=3, max_length=1000)
    approve: bool = False


@router.post("/{project_id}/work-items/{wid}/reschedule")
def reschedule(project_id: uuid.UUID, wid: uuid.UUID, body: RescheduleIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Moves or resizes a task. The baseline is untouched: each changed date becomes a date revision with the reason, approved at once only for
    callers who may approve. Refuses a start before a predecessor finishes; reports successors that the move now squeezes."""
    project = project_or_404(db, user, project_id)
    _require_revisor(user, project)
    w = wi_or_404(db, project_id, wid)
    cur_s, cur_f = current_range(w)
    snapped, adjustments = _snap_dates(db, project, start=body.start, finish=body.finish)
    body.start, body.finish = snapped["start"], snapped["finish"]
    new_s, new_f = body.start or cur_s, body.finish or cur_f
    if w.kind == "milestone":  # a milestone is a single date
        d = body.finish or body.start
        if d is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send the new date")
        new_s = new_f = d
    if new_s is None and new_f is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send a start or a finish date")
    if new_s and new_f and new_f < new_s:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The finish would be before the start")
    if body.approve and "plan:approve" not in user.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: plan:approve")
    names = {i.id: i for i in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id))}
    preds = db.scalars(select(WorkItemDependency).where(WorkItemDependency.successor_id == wid)).all()
    succs = db.scalars(select(WorkItemDependency).where(WorkItemDependency.predecessor_id == wid)).all()
    for d in preds:  # hard rule: this task may not start before a predecessor finishes
        p = names.get(d.predecessor_id)
        pf = current_range(p)[1] if p else None
        if pf and new_s and new_s < pf + timedelta(days=d.lag_days or 0):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY,
                                f"It cannot start on {new_s.isoformat()}: predecessor '{p.title}' finishes {pf.isoformat()}" + (f" (+{d.lag_days} d lag)" if d.lag_days else ""))
    changes = []
    if new_s != cur_s and new_s is not None:
        changes.append(("planned_start", new_s))
    if new_f != cur_f and new_f is not None:
        changes.append(("planned_finish", new_f))
    if not changes:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The dates are unchanged")
    revs = [create_revision(db, user, project, "work_item", w, RevisionIn(field=f, new_date=v, reason=body.reason, approve=False)) for f, v in changes]
    if body.approve:  # later shifts approve the finish first, earlier shifts the start first, so the range is valid at every step
        later = (new_s and cur_s and new_s > cur_s) or (new_f and cur_f and new_f > cur_f)
        for r in sorted(revs, key=lambda r: (r.field != "planned_finish") if later else (r.field != "planned_start")):
            decide(db, user, "work_item", w, r, True)
    conflicts = []
    if body.approve:
        f_now = current_range(w)[1]
        for d in succs:
            sc = names.get(d.successor_id)
            ss = current_range(sc)[0] if sc else None
            if f_now and ss and ss < f_now + timedelta(days=d.lag_days or 0):
                conflicts.append({"id": str(sc.id), "title": sc.title, "starts": ss.isoformat(), "earliest": (f_now + timedelta(days=d.lag_days or 0)).isoformat()})
    db.commit()
    phases = {p.id: p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    return {"item": wi_out(w, project, date.today(), phases), "applied": body.approve, "revisions": [_rev_out(r) for r in revs], "successor_conflicts": conflicts, "date_adjustments": adjustments}


# ------------------------------------------------------------------ phases (add / rename / remove when empty)
class PhaseIn(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    after_id: uuid.UUID | None = None   # create: place the new milestone right below this one
    before_id: uuid.UUID | None = None  # create: or right above this one


class PhaseOrder(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1)


def _place_phase(db: Session, project_id: uuid.UUID, ph: ProjectPhase, after: uuid.UUID | None, before: uuid.UUID | None) -> None:
    """Puts `ph` next to another milestone and renumbers them 1..n."""
    rows = [x for x in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id).order_by(ProjectPhase.sort_order, ProjectPhase.name)) if x.id != ph.id]
    ref = after or before
    if ref is not None:
        at = next((i for i, x in enumerate(rows) if x.id == ref), None)
        if at is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That milestone is not in this project")
        rows.insert(at + 1 if after else at, ph)
    else:
        rows.append(ph)
    for i, x in enumerate(rows, 1):
        x.sort_order = i


def _phase_name_free(db: Session, project_id: uuid.UUID, name: str, ignore: uuid.UUID | None = None) -> None:
    for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id)):
        if p.id != ignore and norm(p.name) == norm(name):
            raise HTTPException(status.HTTP_409_CONFLICT, f"A phase called '{p.name}' already exists")


@router.post("/{project_id}/phases", status_code=status.HTTP_201_CREATED)
def create_phase(project_id: uuid.UUID, body: PhaseIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    name = " ".join(body.name.split())
    _phase_name_free(db, project_id, name)
    ph = ProjectPhase(project_id=project_id, name=name, sort_order=0)
    db.add(ph)
    db.flush()
    _place_phase(db, project_id, ph, body.after_id, body.before_id)
    write_audit(db, user, "create", "project_phase", ph.id, after=row_to_dict(ph))
    db.commit()
    return {"id": ph.id, "name": ph.name}


@router.post("/{project_id}/phases/reorder")
def reorder_phases(project_id: uuid.UUID, body: PhaseOrder, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    mine = {p.id: p for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    if len(set(body.ids)) != len(body.ids) or any(i not in mine for i in body.ids):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send each milestone of this project once")
    rest = [p for p in sorted(mine.values(), key=lambda p: (p.sort_order, p.name)) if p.id not in set(body.ids)]
    for i, p in enumerate([mine[x] for x in body.ids] + rest, 1):
        p.sort_order = i
    db.commit()
    return {"ok": True}


@router.patch("/{project_id}/phases/{phase_id}")
def rename_phase(project_id: uuid.UUID, phase_id: uuid.UUID, body: PhaseIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    ph = db.get(ProjectPhase, phase_id)
    if ph is None or ph.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Phase not found")
    name = " ".join(body.name.split())
    _phase_name_free(db, project_id, name, ph.id)
    before = row_to_dict(ph)
    ph.name = name
    write_audit(db, user, "update", "project_phase", ph.id, before=before, after=row_to_dict(ph))
    db.commit()
    return {"id": ph.id, "name": ph.name}


@router.delete("/{project_id}/phases/{phase_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_phase(project_id: uuid.UUID, phase_id: uuid.UUID, with_tasks: bool = False, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    ph = db.get(ProjectPhase, phase_id)
    if ph is None or ph.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Phase not found")
    if with_tasks:  # the milestone's tasks (and their sub-tasks) go to the trash, restorable
        for w in db.scalars(select(WorkItem).where(WorkItem.phase_id == phase_id, WorkItem.parent_id.is_(None))).all():
            require_record(user, "work_item", w.id, "delete", project.id, project.customer_id)
            move(db, user, "work_item", w, "delete")
        db.flush()
        for w in db.scalars(select(WorkItem).where(WorkItem.phase_id == phase_id).execution_options(lifecycle="all")).all():
            w.phase_id = None  # trashed tasks keep no link to a milestone that no longer exists
        db.flush()
    if not with_tasks and db.scalar(select(func.count()).select_from(WorkItem).where(WorkItem.phase_id == phase_id).execution_options(lifecycle="all")):
        raise HTTPException(status.HTTP_409_CONFLICT, "The phase still has tasks (including archived or trashed ones). Move or purge them first")
    write_audit(db, user, "delete", "project_phase", ph.id, before=row_to_dict(ph))
    db.delete(ph)
    db.commit()


def _modes(user, project):
    return field_modes(user, "work_item", project.id, project.customer_id)
