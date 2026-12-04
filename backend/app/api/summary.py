"""The project summary: one read that answers 'how is this project doing, what is late, what is next, what needs me'. Also the attachment summary."""
import uuid
from collections import Counter, defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.deps import get_db, require
from app.models import Project, ProjectPhase, RegisterItem, TaskApproval, User, WorkItemDependency
from app.models.canonical import WorkItem
from app.models.workspace import Attachment, UatDefect, UatScenario
from app.modules.planning.delays import assess, task_grace

router = APIRouter()  # /projects


def _fmt(d: date | None) -> str | None:
    return d.isoformat() if d else None


@router.get("/{project_id}/summary")
def project_summary(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p: Project = project_or_404(db, user, project_id)
    today = as_of or date.today()
    from app.core import cache

    ckey = ("summary", str(project_id), today.isoformat(), user.account_type == "customer")
    hit = cache.get(ckey)
    if hit is not None:
        return hit
    grace = p.delay_grace_days or 0
    items = list(db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None))))
    phases = {ph.id: ph for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id).order_by(ProjectPhase.sort_order))}
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    tasks = [w for w in items if w.kind != "milestone"]
    by_status: Counter = Counter()
    late, soon, per_phase = [], [], defaultdict(lambda: {"total": 0, "done": 0, "late": 0, "finish": None})
    for w in tasks:
        a = assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category, w.actual_start, w.actual_finish, today, task_grace(w, p))
        cat = "done" if a.closed else (w.status_category or "not_started")
        by_status[cat] += 1
        ph = per_phase[w.phase_id]
        ph["total"] += 1
        ph["done"] += 1 if a.closed else 0
        ph["late"] += 1 if (a.overdue or a.start_delayed) else 0
        if a.effective_finish and (ph["finish"] is None or a.effective_finish > ph["finish"]):
            ph["finish"] = a.effective_finish
        row = {"id": str(w.id), "title": w.title, "phase": phases[w.phase_id].name if w.phase_id in phases else None, "finish": _fmt(a.effective_finish),
               "days_late": a.days_late if a.overdue else max((today - a.effective_start).days - grace, 0) if a.effective_start else 0, "slip": a.slippage_days, "who": names.get(w.responsible_user_id),
               "kind": "finish" if a.overdue else "start"}
        if a.overdue or a.start_delayed:
            late.append(row)
        elif not a.closed and a.effective_finish and today <= a.effective_finish <= today + timedelta(days=14):
            soon.append(row)
    late.sort(key=lambda r: -r["days_late"])
    soon.sort(key=lambda r: r["finish"] or "")
    total, done = len(tasks), by_status["done"]
    pct = round(100 * done / total) if total else 0
    # one health rule for the whole app: the same light as the Home dashboard and Reports, counting late items from every tab
    # (plan, trackers, Pending, Delivered, UAT, Reports & integrations, sign-offs) and high-impact risks on the Register
    from app.modules.dashboards import insight, metrics

    ins = insight.project_insight(db, metrics.load(db, p, today), with_radar=False)
    health = "green" if ins["health"]["light"] == "none" else ins["health"]["light"]
    pct = ins["progress"]["pct"] if ins["progress"]["pct"] is not None else pct  # one percent-complete for the whole app
    reasons = list(ins["health"]["reasons"])
    late_by_source = ins["delay"]["by_source"]
    # milestones: the next ones coming up
    ms = []
    for pid_, ph in phases.items():
        s = per_phase.get(pid_)
        if not s or not s["total"]:
            continue
        ms.append({"id": str(pid_), "name": ph.name, "total": s["total"], "done": s["done"], "late": s["late"], "finish": _fmt(s["finish"]), "pct": round(100 * s["done"] / s["total"])})
    # tasks that wait on a late task
    open_ids = {w.id: w for w in tasks if w.status_category not in ("done", "cancelled")}
    blocked = []
    for d in db.scalars(select(WorkItemDependency).where(WorkItemDependency.project_id == project_id)):
        pred, succ = open_ids.get(d.predecessor_id), open_ids.get(d.successor_id)
        if pred is None or succ is None:
            continue
        a = assess(pred.planned_start, pred.planned_finish, pred.revised_start, pred.revised_finish, pred.status_category, pred.actual_start, pred.actual_finish, today, task_grace(pred, p))
        if a.overdue:
            blocked.append({"id": str(succ.id), "title": succ.title, "waiting_on": pred.title, "waiting_on_id": str(pred.id), "days_late": a.days_late})
    # people: open work and late work per person
    load: dict = defaultdict(lambda: {"open": 0, "late": 0})
    for w in open_ids.values():
        if w.responsible_user_id:
            load[w.responsible_user_id]["open"] += 1
    lateids = {r["id"] for r in late}
    for w in open_ids.values():
        if w.responsible_user_id and str(w.id) in lateids:
            load[w.responsible_user_id]["late"] += 1
    people = sorted(({"user_id": str(k), "name": names.get(k, "?"), **v} for k, v in load.items()), key=lambda x: (-x["late"], -x["open"]))[:8]
    reg = db.execute(select(RegisterItem.kind, func.count()).where(RegisterItem.project_id == project_id, RegisterItem.status.in_(["open", "mitigating", "in_progress", "proposed"])).group_by(RegisterItem.kind)).all()
    appr = db.scalar(select(func.count()).select_from(TaskApproval).where(TaskApproval.project_id == project_id, TaskApproval.status == "pending")) or 0
    atts = db.execute(select(func.count(), func.coalesce(func.sum(Attachment.size_bytes), 0)).where(Attachment.project_id == project_id)).one()
    uat_total = db.scalar(select(func.count()).select_from(UatScenario).where(UatScenario.project_id == project_id)) or 0
    defects = db.scalar(select(func.count()).select_from(UatDefect).where(UatDefect.project_id == project_id)) or 0
    if user.account_type == "customer":  # the customer sees progress, not the internal people, registers or files
        people, reg, appr, atts = [], [], 0, (0, 0)
    return cache.put(ckey, {
        "as_of": today.isoformat(), "health": health, "health_reasons": reasons, "progress": pct, "late_by_source": late_by_source,
        "late_items": ins["health"]["delayed"], "open_items": ins["health"]["open"],
        "counts": {"total": total, "done": done, "in_progress": by_status["in_progress"], "not_started": by_status["not_started"] + by_status["pending"], "blocked": by_status["blocked"], "late": len(late), "due_soon": len(soon)},
        "go_live": _fmt(p.target_go_live), "late": late[:10], "due_soon": soon[:10], "milestones": ms, "blocked_by_late": blocked[:10], "people": people,
        "register": {k: n for k, n in reg}, "approvals_waiting": appr, "attachments": {"count": atts[0], "bytes": int(atts[1])}, "uat": {"scenarios": uat_total, "defects": defects},
    })


# ------------------------------------------------------------------ attachments, all in one place
_ENTITY_LABEL = {"work_item": "Task", "delivery_item": "Delivery", "dependency_item": "Pending item", "uat_scenario": "UAT scenario", "uat_defect": "UAT defect", "register_item": "Register", "project": "Project"}


@router.get("/{project_id}/attachment-summary")
def attachment_summary(project_id: uuid.UUID, q: str | None = None, kind: str | None = None, page: int = 1, size: int = 60, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    project_or_404(db, user, project_id)
    stmt = select(Attachment).where(Attachment.project_id == project_id).order_by(Attachment.created_at.desc())
    rows = list(db.scalars(stmt))
    titles = {w.id: w.title for w in db.scalars(select(WorkItem).where(WorkItem.id.in_({a.entity_id for a in rows if a.entity_type == "work_item"})))} if rows else {}

    def ext(name: str) -> str:
        return name.rsplit(".", 1)[-1].lower() if "." in name else ""
    out, kinds = [], Counter()
    for a in rows:
        e = ext(a.filename)
        kinds[e or "other"] += 1
        if q and q.lower() not in a.filename.lower() and q.lower() not in str(titles.get(a.entity_id, "")).lower():
            continue
        if kind and (e or "other") != kind:
            continue
        out.append({"id": str(a.id), "filename": a.filename, "ext": e, "size": a.size_bytes, "note": a.note, "by": a.uploaded_by_email, "at": a.created_at.isoformat() if getattr(a, "created_at", None) else None,
                    "entity_type": a.entity_type, "entity_id": str(a.entity_id), "where": _ENTITY_LABEL.get(a.entity_type, a.entity_type), "title": titles.get(a.entity_id)})
    size = max(1, min(size, 200))
    page = max(1, page)
    return {"items": out[(page - 1) * size: page * size], "matched": len(out), "page": page, "size": size, "total": len(rows), "bytes": sum(a.size_bytes for a in rows), "by_type": dict(kinds)}


# ------------------------------------------------------------------ what a changed date on a detail line does
from pydantic import BaseModel  # noqa: E402


class DateRuleIn(BaseModel):
    mode: str


@router.get("/{project_id}/date-rule")
def get_date_rule(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    return {"mode": p.date_rule or "pm_applies"}


@router.put("/{project_id}/date-rule")
def set_date_rule(project_id: uuid.UUID, body: DateRuleIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """pm_applies: the project manager's change moves the task at once, anyone else's is a request. always_request: every change is a request for approval."""
    from app.api.plan import may_revise
    from app.core.audit import write_audit

    p = project_or_404(db, user, project_id)
    if not may_revise(user, p):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the project manager can change this rule")
    if body.mode not in ("pm_applies", "always_request"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "mode must be pm_applies or always_request")
    before = p.date_rule
    p.date_rule = body.mode
    write_audit(db, user, "update", "project", p.id, before={"date_rule": before}, after={"date_rule": body.mode})
    db.commit()
    return {"mode": p.date_rule}


# ------------------------------------------------------------------ how late a task is before the project manager and top management are told
class NoticeWaitsIn(BaseModel):
    pm_after: str
    top_after: str


@router.get("/{project_id}/delay-notices")
def get_notice_waits(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    return {"pm_after": p.notice_pm_after or "3", "top_after": p.notice_top_after or "5"}


@router.put("/{project_id}/delay-notices")
def set_notice_waits(project_id: uuid.UUID, body: NoticeWaitsIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Days are working days of the project calendar; 1w, 2w and 1m are calendar time; off never tells them."""
    from app.api.plan import may_revise
    from app.core.audit import write_audit
    from app.core.automation import WAITS

    p = project_or_404(db, user, project_id)
    if not may_revise(user, p):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the project manager can change when people are told")
    ok = [k for k in WAITS if k != "0"]
    if body.pm_after not in ok or body.top_after not in ok:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose 1 to 6 days, 1 week, 2 weeks, 1 month or never")
    before = {"notice_pm_after": p.notice_pm_after, "notice_top_after": p.notice_top_after}
    p.notice_pm_after, p.notice_top_after = body.pm_after, body.top_after
    write_audit(db, user, "update", "project", p.id, before=before, after={"notice_pm_after": p.notice_pm_after, "notice_top_after": p.notice_top_after})
    db.commit()
    return {"pm_after": p.notice_pm_after, "top_after": p.notice_top_after}


# ------------------------------------------------------------------ is this project set up so that people are actually reached?
@router.get("/{project_id}/setup-health")
def setup_health(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """A short checklist of what a project needs before notifications, escalation and My Tasks work: an owner, a team, people on tasks, dates, a customer e-mail."""
    from app.models import Customer

    p = project_or_404(db, user, project_id)
    tasks = [w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None), WorkItem.kind == "task"))]
    open_ = [w for w in tasks if w.status_category not in ("done", "cancelled")]
    from app.models import WorkItemPerson

    owned = set(db.scalars(select(WorkItemPerson.work_item_id).where(WorkItemPerson.work_item_id.in_([w.id for w in open_]), WorkItemPerson.kind == "responsible"))) if open_ else set()
    unassigned = [w for w in open_ if w.responsible_user_id is None and w.id not in owned]
    undated = [w for w in open_ if not (w.planned_finish or w.revised_finish)]
    cust = db.get(Customer, p.customer_id)
    from app.core.escalation import customer_recipients

    reach = customer_recipients(db, cust)  # the customer's hierarchy team (and any older contact e-mail)
    from app.api.hierarchy import team_users
    from app.core.deps import accessible_project_ids

    on_team = {u.id: u for u in team_users(db, p)}
    for pid_, in db.execute(select(WorkItemPerson.user_id).join(WorkItem, WorkItem.id == WorkItemPerson.work_item_id).where(WorkItem.project_id == project_id).distinct()):
        if pid_ not in on_team and (uu := db.get(User, pid_)) is not None and uu.status == "ACTIVE":
            on_team[pid_] = uu
    blind = [u for u in on_team.values() if u.account_type not in ("admin", "customer") and (a := accessible_project_ids(db, u)) is not None and project_id not in a]
    from app.api.setup_approval import setup as _setup

    sa = _setup(project_id, db, user)
    waiting = sum(len(v) for v in sa["masters"].values()) + len(sa["people"])  # drafts from an upload that nobody has approved or mapped yet
    checks = [
        {"key": "drafts", "ok": waiting == 0, "label": "Approve the masters and people", "detail": f"{waiting} draft{'s' if waiting != 1 else ''} from the upload {'are' if waiting != 1 else 'is'} waiting to be approved or mapped onto existing records." if waiting else "All approved", "fix": "setup", "count": waiting},
        {"key": "access", "ok": not blind, "label": "People who cannot open the project", "detail": (", ".join(u.full_name for u in blind[:5]) + (f" and {len(blind) - 5} more" if len(blind) > 5 else "") + ": they are on the team or have tasks here but the project does not appear for them.") if blind else "Everyone on the team can open it", "fix": "access", "count": len(blind)},
        {"key": "owner", "ok": p.manager_id is not None, "label": "Project owner", "detail": "Delay notices and date approvals go to the owner." if p.manager_id is None else "Set", "fix": "edit"},
        {"key": "team", "ok": p.team_id is not None, "label": "Project team", "detail": "Pick the hierarchy team so people get access and escalations know who is above whom." if p.team_id is None else "Linked", "fix": "edit"},
        {"key": "assigned", "ok": not unassigned, "label": "People on tasks", "detail": f"{len(unassigned)} of {len(open_)} open tasks have nobody responsible, so nobody is told about them." if unassigned else "Every open task has someone responsible", "fix": "assign", "count": len(unassigned)},
        {"key": "dated", "ok": not undated, "label": "Dates on tasks", "detail": f"{len(undated)} open tasks have no finish date, so they can never be late." if undated else "Every open task has a finish date", "fix": "plan", "count": len(undated)},
        {"key": "email", "ok": bool(reach), "label": "Customer contacts", "detail": ("Nobody on the customer's side can be told when a task they hold runs late. Link the customer's hierarchy team (people whose designation is Customer contact)."
                                                                                 if not reach else f"{len(reach)} customer {'person is' if len(reach) == 1 else 'people are'} told about their delays"), "fix": "hierarchy"},
    ]
    checks = [c for c in checks if c["key"] != "access" or not c["ok"]]  # shown only when there is something to fix
    return {"checks": checks, "done": sum(1 for c in checks if c["ok"]), "total": len(checks)}


class BulkAssignIn(BaseModel):
    user_id: uuid.UUID
    phase_id: uuid.UUID | None = None  # only tasks of this milestone
    only_unassigned: bool = True


@router.post("/{project_id}/bulk-assign")
def bulk_assign(project_id: uuid.UUID, body: BulkAssignIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Gives one person every unassigned open task (of a milestone, or of the whole project). They get ONE notice, not one per task."""
    from app.api.hierarchy import check_assignable, check_on_team
    from app.api.plan import set_people
    from app.core.audit import write_audit
    from app.core.escalation import notify

    p = project_or_404(db, user, project_id)
    check_on_team(db, p, [body.user_id])
    check_assignable(db, p, user, [body.user_id])
    stmt = select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None), WorkItem.kind == "task",
                                  or_(WorkItem.status_category.is_(None), WorkItem.status_category.notin_(["done", "cancelled"])))
    if body.phase_id:
        stmt = stmt.where(WorkItem.phase_id == body.phase_id)
    from app.models import WorkItemPerson

    rows = list(db.scalars(stmt))
    has = set(db.scalars(select(WorkItemPerson.work_item_id).where(WorkItemPerson.work_item_id.in_([w.id for w in rows]), WorkItemPerson.kind == "responsible"))) if rows else set()
    todo = [w for w in rows if not body.only_unassigned or (w.responsible_user_id is None and w.id not in has)]
    for w in todo:
        set_people(db, w, "responsible", [body.user_id] if body.only_unassigned else [body.user_id])
    target = db.get(User, body.user_id)
    if todo and target is not None and target.id != user.id:
        titles = ", ".join(w.title for w in todo[:5]) + (f" and {len(todo) - 5} more" if len(todo) > 5 else "")
        notify(db, target, "assignment", f"{len(todo)} task{'s' if len(todo) != 1 else ''} assigned to you in {p.code}", f"{user.full_name} made you responsible for: {titles}.", f"/my-tasks", p.id)
    write_audit(db, user, "update", "project", p.id, after={"bulk_assign": {"user": str(body.user_id), "tasks": len(todo)}})
    db.commit()
    return {"assigned": len(todo)}


# ------------------------------------------------------------------ the plan as an Excel file
@router.get("/{project_id}/plan-export")
def plan_export(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The whole plan in one workbook: a Plan sheet (one row per task, in milestone order) and a Detail lines sheet (every detail grid row)."""
    import io

    from fastapi import Response
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    from app.models import TaskDetailRow, TaskDetailSheet, WorkItemPerson

    p = project_or_404(db, user, project_id)
    today = as_of or date.today()
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    phases = {ph.id: ph for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id).order_by(ProjectPhase.sort_order))}
    items = list(db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None))))
    by_id = {w.id: w for w in items}
    people: dict = defaultdict(lambda: {"responsible": [], "notification": []})
    for pid_, uid, kind in db.execute(select(WorkItemPerson.work_item_id, WorkItemPerson.user_id, WorkItemPerson.kind).where(WorkItemPerson.work_item_id.in_(list(by_id)))) if by_id else []:
        people[pid_][kind].append(names.get(uid, "?"))
    order = {pid_: i for i, pid_ in enumerate(phases)}
    items.sort(key=lambda w: (order.get(w.phase_id, 999), w.sort_order or 0))
    wb = Workbook()
    ws = wb.active
    ws.title = "Plan"
    head = ["Milestone", "Task", "Parent task", "Kind", "Status", "Responsible", "Notification users", "Planned start", "Planned finish", "Revised start", "Revised finish", "Late (days)", "Percent done", "Remarks"]
    ws.append(head)
    for w in items:
        a = assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category, w.actual_start, w.actual_finish, today, task_grace(w, p))
        ws.append([phases[w.phase_id].name if w.phase_id in phases else "", w.title, by_id[w.parent_id].title if w.parent_id in by_id else "", w.kind, w.status_raw or w.status_category or "",
                   ", ".join(people[w.id]["responsible"]) or names.get(w.responsible_user_id, ""), ", ".join(people[w.id]["notification"]),
                   w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, a.days_late or None, w.percent_complete, w.remarks or ""])
    ds = wb.create_sheet("Detail lines")
    ds.append(["Milestone", "Task", "Grid", "Line"])
    sheets = {s.work_item_id: s for s in db.scalars(select(TaskDetailSheet).where(TaskDetailSheet.project_id == project_id))}
    keys: list[str] = []
    rows_out = []
    for w in items:
        s = sheets.get(w.id)
        if s is None:
            continue
        labels = {c["key"]: c.get("label", c["key"]) for c in (s.columns or [])}
        ptypes = {c["key"] for c in (s.columns or []) if c.get("type") == "person"}
        for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id).order_by(TaskDetailRow.sort_order)):
            data = {}
            for k, v in (r.data or {}).items():
                if k in ptypes and v:
                    try:
                        v = names.get(uuid.UUID(str(v)), v)
                    except ValueError:
                        pass
                lbl = labels.get(k, k)
                data[lbl] = v
                if lbl not in keys:
                    keys.append(lbl)
            rows_out.append((phases[w.phase_id].name if w.phase_id in phases else "", w.title, s.title, data))
    ds.append(["Milestone", "Task", "Grid", *keys])
    ds.delete_rows(1)
    for ms, t, g, data in rows_out:
        ds.append([ms, t, g, *[data.get(k) for k in keys]])
    for sheet in (ws, ds):
        for c in sheet[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="231C4F")
            c.alignment = Alignment(vertical="center")
        sheet.freeze_panes = "A2"
        for i, col in enumerate(sheet.columns, 1):
            width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
            sheet.column_dimensions[get_column_letter(i)].width = min(max(width + 2, 10), 60)
        for row in sheet.iter_rows(min_row=2):
            for c in row:
                if isinstance(c.value, date):
                    c.number_format = "dd mmm yyyy"
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{p.code}-plan-{today.isoformat()}.xlsx"'})


@router.post("/{project_id}/sync-access")
def sync_access(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Gives access to everyone who is on the project's team or has a task here but cannot open it yet."""
    from app.api.hierarchy import grant_access, team_users
    from app.models import WorkItemPerson

    p = project_or_404(db, user, project_id)
    ids = {u.id for u in team_users(db, p)}
    ids |= set(db.scalars(select(WorkItemPerson.user_id).join(WorkItem, WorkItem.id == WorkItemPerson.work_item_id).where(WorkItem.project_id == project_id)))
    names = grant_access(db, p, list(ids), user, "access repaired: on the team or given tasks")
    db.commit()
    return {"granted": names}
