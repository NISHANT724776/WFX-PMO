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
from app.modules.planning.delays import assess

router = APIRouter()  # /projects


def _fmt(d: date | None) -> str | None:
    return d.isoformat() if d else None


@router.get("/{project_id}/summary")
def project_summary(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p: Project = project_or_404(db, user, project_id)
    today = as_of or date.today()
    grace = p.delay_grace_days or 0
    items = list(db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None))))
    phases = {ph.id: ph for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id).order_by(ProjectPhase.sort_order))}
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    tasks = [w for w in items if w.kind != "milestone"]
    by_status: Counter = Counter()
    late, soon, per_phase = [], [], defaultdict(lambda: {"total": 0, "done": 0, "late": 0, "finish": None})
    for w in tasks:
        a = assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category, w.actual_start, w.actual_finish, today, grace)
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
    health = "red" if (late and (len(late) >= max(3, total * 0.2) or late[0]["days_late"] > 14)) else "amber" if late else "green"
    reasons = []
    if late:
        reasons.append(f"{len(late)} task{'s' if len(late) != 1 else ''} late or not started on time; the longest by {late[0]['days_late']} day{'s' if late[0]['days_late'] != 1 else ''}")
    if p.target_go_live:
        fin = max((r["finish"] for r in (per_phase[k] for k in per_phase) if r["finish"]), default=None)
        if fin and fin > p.target_go_live:
            health = "red"
            reasons.append(f"the plan ends {(fin - p.target_go_live).days} day(s) after the target go-live")
    if not reasons:
        reasons.append("Nothing is late")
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
        a = assess(pred.planned_start, pred.planned_finish, pred.revised_start, pred.revised_finish, pred.status_category, pred.actual_start, pred.actual_finish, today, grace)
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
    return {
        "as_of": today.isoformat(), "health": health, "health_reasons": reasons, "progress": pct,
        "counts": {"total": total, "done": done, "in_progress": by_status["in_progress"], "not_started": by_status["not_started"] + by_status["pending"], "blocked": by_status["blocked"], "late": len(late), "due_soon": len(soon)},
        "go_live": _fmt(p.target_go_live), "late": late[:10], "due_soon": soon[:10], "milestones": ms, "blocked_by_late": blocked[:10], "people": people,
        "register": {k: n for k, n in reg}, "approvals_waiting": appr, "attachments": {"count": atts[0], "bytes": int(atts[1])}, "uat": {"scenarios": uat_total, "defects": defects},
    }


# ------------------------------------------------------------------ attachments, all in one place
_ENTITY_LABEL = {"work_item": "Task", "delivery_item": "Delivery", "dependency_item": "Pending item", "uat_scenario": "UAT scenario", "uat_defect": "UAT defect", "register_item": "Register", "project": "Project"}


@router.get("/{project_id}/attachment-summary")
def attachment_summary(project_id: uuid.UUID, q: str | None = None, kind: str | None = None, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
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
    return {"items": out, "total": len(rows), "bytes": sum(a.size_bytes for a in rows), "by_type": dict(kinds)}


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
