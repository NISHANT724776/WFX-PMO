"""The project log: one standard, readable record of every change made inside a project (who, when, what, old to new), for the whole project, for one tab (area),
or for one task and its detail grid. Read from the audit trail; nothing here writes."""
import csv
import io
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.api.workspace import _LABEL, _QUIET
from app.core.deps import get_db, internal_only, require
from app.models import AuditLog, Product, ProjectPhase, User
from app.models.canonical import WorkItem

router = APIRouter()  # /projects

AREAS: list[tuple[str, str]] = [("plan", "Plan"), ("details", "Detail grids"), ("approvals", "Approvals"), ("delivery", "Delivery"), ("pending", "Pending"), ("register", "Register"), ("rules", "Rules"),
                                ("uat", "UAT"), ("reports", "Reports & integrations"), ("trackers", "Trackers"), ("files", "Files"), ("comments", "Comments"), ("project", "Project and access")]
AREA_LABEL = dict(AREAS)
AREA_OF_TYPE = {
    "work_item": "plan", "project_phase": "plan", "work_item_dependency": "plan", "date_revision": "plan", "work_item_assignees": "plan", "week_plan_item": "plan", "coverage_activity": "plan",
    "task_detail_row": "details", "task_detail_sheet": "details", "task_approval": "approvals",
    "delivery_item": "delivery", "brd_requirement": "delivery", "helpdesk_item": "delivery", "scope_decision": "delivery", "discussion": "delivery", "requirement_link": "delivery", "link": "delivery",
    "dependency_item": "pending", "action_item": "pending", "register_item": "register", "automation_rule": "rules", "uat_scenario": "uat", "uat_defect": "uat",
    "integration_item": "reports", "report_item": "reports", "gap_specification": "trackers", "approval_gate": "trackers", "tracker_event": "trackers",
}
ENTITY_LABEL = {"work_item": "task", "project_phase": "milestone", "task_detail_row": "detail line", "task_detail_sheet": "detail grid", "register_item": "register item", "automation_rule": "rule",
                "work_item_dependency": "dependency", "date_revision": "date change", "task_approval": "approval request", "delivery_item": "delivery item", "brd_requirement": "requirement",
                "helpdesk_item": "helpdesk item", "dependency_item": "pending item", "uat_scenario": "UAT scenario", "uat_defect": "UAT defect", "integration_item": "integration", "report_item": "report",
                "project": "project", "project_escalation": "escalation matrix", "project_product": "product", "project_site": "site", "user_project_access": "access", "week_plan_item": "week plan item",
                "requirement_link": "link", "action_item": "action", "gap_specification": "gap", "approval_gate": "approval gate", "coverage_activity": "coverage activity"}
VERB = {"grant": "gave access to", "create": "created", "delete": "deleted", "restore": "restored", "archive": "archived", "duplicate": "duplicated", "approve_revision": "approved", "reject_revision": "rejected",
        "approval_request": "asked for approval of", "approval_approved": "approved", "approval_rejected": "rejected", "approval_cancelled": "withdrew the approval request for", "move_week": "moved",
        "escalated": "escalated", "resolved": "resolved", "reopened": "reopened", "purge": "permanently deleted", "map": "linked", "unmap": "unlinked", "import": "imported", "import_commit": "imported into"}
META = {"project_id", "work_item_id", "task", "grid", "row_id", "line", "title_", "customer_id", "created_by", "requested_by", "decided_by", "decided_by_email", "requested_by_email", "uploaded_by", "uploaded_by_email",
        "storage_name", "sha256", "needs_review", "review_notes", "stage_changed_at", "last_login_at"}
LIFECYCLE = ("archive", "restore", "delete", "purge")


def area_of(entity_type: str, action: str) -> str:
    if action in ("attach", "detach"):
        return "files"
    if action in ("comment", "comment_delete"):
        return "comments"
    return AREA_OF_TYPE.get(entity_type, "project")


def _types_for(area: str) -> set[str]:
    return {t for t, a in AREA_OF_TYPE.items() if a == area} | ({"project", "project_escalation", "project_product", "project_site", "user_project_access", "raci", "import_batch"} if area == "project" else set())


def _name(d: dict) -> str:
    for k in ("title", "name", "filename", "line", "code", "description", "body"):
        v = (d or {}).get(k)
        if v and isinstance(v, str):
            return v.strip()[:90]
    return ""


def _stamp(dt: datetime) -> str:
    return dt.replace(tzinfo=dt.tzinfo or timezone.utc).isoformat()


@router.get("/{project_id}/log")
def project_log(project_id: uuid.UUID, area: Optional[str] = None, action: Optional[str] = None, who: Optional[str] = None, entity_type: Optional[str] = None, entity_id: Optional[uuid.UUID] = None,
                q: Optional[str] = None, date_from: Optional[date] = None, date_to: Optional[date] = None, page: int = Query(1, ge=1), size: int = Query(40, ge=1, le=200), format: str = "json",
                db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    """Newest first. area: one or several of plan, details, approvals, delivery, pending, register, rules, uat, reports, trackers, files, comments, project (comma separated).
    entity_id with area=details gives one task's detail-grid history; with area=plan one task's own history. action=archive,restore,delete,purge gives the archive trail."""
    project_or_404(db, user, project_id)
    base = [AuditLog.project_id == project_id]
    if who:
        base.append(AuditLog.user_email == who)
    if date_from:
        base.append(AuditLog.at >= datetime.combine(date_from, datetime.min.time(), tzinfo=timezone.utc))
    if date_to:
        base.append(AuditLog.at < datetime.combine(date_to + timedelta(days=1), datetime.min.time(), tzinfo=timezone.utc))
    if entity_id:
        base.append(AuditLog.entity_id == str(entity_id))
    if entity_type:
        base.append(AuditLog.entity_type.in_([x for x in entity_type.split(",") if x]))
    if action:
        base.append(AuditLog.action.in_([x for x in action.split(",") if x]))
    filt = list(base)
    areas = [a for a in (area or "").split(",") if a in AREA_LABEL]
    if areas:
        types: set[str] = set()
        acts: list[str] = []
        for a in areas:
            types |= _types_for(a)
            if a == "files":
                acts += ["attach", "detach"]
            if a == "comments":
                acts += ["comment", "comment_delete"]
        conds = []
        if types:
            conds.append(AuditLog.entity_type.in_(types) & AuditLog.action.notin_(["attach", "detach", "comment", "comment_delete"]))
        if acts:
            conds.append(AuditLog.action.in_(acts))
        filt.append(or_(*conds))
    stmt = select(AuditLog).where(*filt).order_by(AuditLog.at.desc())
    # facets for the filter bar: how many changes per area and who made them (ignoring the area filter itself)
    facet_rows = db.execute(select(AuditLog.entity_type, AuditLog.action, func.count()).where(*base).group_by(AuditLog.entity_type, AuditLog.action)).all()
    counts: dict[str, int] = {}
    for et, ac, n in facet_rows:
        counts[area_of(et, ac)] = counts.get(area_of(et, ac), 0) + n
    people = [e for (e,) in db.execute(select(AuditLog.user_email).where(AuditLog.project_id == project_id).distinct()) if e]
    names = {u.email: u.full_name for u in db.scalars(select(User).where(User.email.in_(people)))} if people else {}
    scan = 2000 if q else None
    rows = list(db.scalars(stmt.limit(scan))) if q else None
    total = None
    if rows is None:
        total = db.scalar(select(func.count()).select_from(AuditLog).where(*filt)) or 0
        rows = list(db.scalars(stmt.offset((page - 1) * size).limit(size))) if format == "json" else list(db.scalars(stmt.limit(5000)))
    # lookups to turn ids into words
    uids, wids = set(), set()
    for r in rows:
        for d in (r.before or {}, r.after or {}):
            for k in ("responsible_user_id", "notification_user_id", "approver_user_id", "owner_user_id"):
                if d.get(k):
                    try:
                        uids.add(uuid.UUID(str(d[k])))
                    except ValueError:
                        pass
        if r.entity_type in ("work_item", "task_detail_row", "task_detail_sheet") and r.entity_id:
            try:
                wids.add(uuid.UUID(r.entity_id))
            except ValueError:
                pass
    uname = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(uids)))} if uids else {}
    wtitle = {w.id: w.title for w in db.scalars(select(WorkItem).where(WorkItem.id.in_(wids)))} if wids else {}
    phases = {str(p.id): p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    products = {str(p.id): p.code for p in db.scalars(select(Product))}

    def show(k: str, v):
        if v in (None, ""):
            return "empty"
        if k in ("responsible_user_id", "notification_user_id", "approver_user_id", "owner_user_id"):
            try:
                return uname.get(uuid.UUID(str(v)), "someone")
            except ValueError:
                return "someone"
        if k == "phase_id":
            return phases.get(str(v), "a milestone")
        if k == "product_id":
            return products.get(str(v), "a product")
        return str(v)

    out = []
    for r in rows:
        a_, b_ = r.before or {}, r.after or {}
        ar = area_of(r.entity_type, r.action)
        et = ENTITY_LABEL.get(r.entity_type, r.entity_type.replace("_", " "))
        if r.entity_type == "register_item":
            et = (b_.get("kind") or a_.get("kind") or "register item")
        if r.entity_type == "work_item" and ((b_.get("kind") or a_.get("kind")) == "milestone"):
            et = "milestone"
        title = _name(b_) or _name(a_)
        if r.entity_type in ("work_item",) and r.entity_id:
            try:
                title = wtitle.get(uuid.UUID(r.entity_id)) or title
            except ValueError:
                pass
        item_task = (b_.get("task") or a_.get("task") or title) if r.entity_type.startswith("task_detail") else None
        changes = []
        summary = ""
        text = None
        if r.action == "update":
            for k in sorted(set(a_) | set(b_)):
                if k in _QUIET or k in META or _LABEL.get(k, k) is None or a_.get(k) == b_.get(k):
                    continue
                changes.append({"label": _LABEL.get(k, k.replace("_", " ")), "from": show(k, a_.get(k)), "to": show(k, b_.get(k))})
            if not changes:
                continue
            summary = f"changed {', '.join(c['label'] for c in changes[:3])}{' and more' if len(changes) > 3 else ''} on the {et}"
        elif r.action == "grant":
            summary = f"gave {b_.get('person', 'someone')} access to the project ({b_.get('reason', 'added to the project')})"
        elif r.action == "comment":
            summary, text = "commented", (b_.get("body") or "")[:240]
        elif r.action == "attach":
            summary = f"attached {b_.get('filename', 'a file')}"
        elif r.action == "detach":
            summary = f"removed {a_.get('filename', 'a file')}"
        elif r.action == "comment_delete":
            summary = "removed a comment"
        elif r.action in ("create",) and r.entity_type == "task_detail_row":
            summary = "added a detail line"
            changes = [{"label": k, "from": "", "to": str(v)} for k, v in b_.items() if k not in META and k not in _QUIET][:8]
        elif r.action == "delete" and r.entity_type == "task_detail_row":
            summary = "deleted a detail line"
            changes = [{"label": k, "from": str(v), "to": ""} for k, v in a_.items() if k not in META and k not in _QUIET][:8]
        else:
            summary = f"{VERB.get(r.action, r.action.replace('_', ' '))} the {et}"
        if r.entity_type == "task_detail_sheet" and r.action == "update":
            summary = "changed the columns of the detail grid"
        link_tab = {"plan": "Plan", "details": "Plan", "approvals": "Plan", "delivery": "Delivery", "pending": "Pending", "register": "Register", "rules": "Rules", "uat": "UAT", "reports": "Reports & integrations",
                    "trackers": "Dashboard", "files": "Plan", "comments": "Plan", "project": "Summary"}[ar]
        link = f"/projects/{project_id}?tab={link_tab}" + (f"&task={r.entity_id}" if r.entity_type in ("work_item", "task_detail_row", "task_detail_sheet", "task_approval") and r.entity_id and r.entity_type != "task_approval" else "")
        item = {"id": str(r.id), "at": _stamp(r.at), "who": names.get(r.user_email or "", r.user_email or "System"), "email": r.user_email, "area": ar, "area_label": AREA_LABEL[ar], "entity_type": r.entity_type,
                "entity_label": et, "entity_id": r.entity_id, "title": item_task or title, "line": (a_.get("line") or b_.get("line")) if r.entity_type == "task_detail_row" else None, "grid": (a_.get("grid") or b_.get("grid")) if r.entity_type.startswith("task_detail") else None,
                "action": r.action, "summary": summary, "changes": changes, "text": text, "link": link}
        if q:
            hay = " ".join([item["who"], item["title"] or "", summary, item["line"] or "", " ".join(f"{c['label']} {c['from']} {c['to']}" for c in changes), text or ""]).lower()
            if q.lower() not in hay:
                continue
        out.append(item)
    if q:
        total = len(out)
        out = out[(page - 1) * size: page * size] if format == "json" else out
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["When (UTC)", "Who", "Area", "What", "Item", "Detail line", "Changes"])
        for i in out:
            w.writerow([i["at"], i["who"], i["area_label"], i["summary"], i["title"] or "", i["line"] or "", "; ".join(f"{c['label']}: {c['from']} -> {c['to']}" for c in i["changes"])])
        return Response(buf.getvalue().encode("utf-8-sig"), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="project-log-{project_id}.csv"'})
    return {"items": out, "total": total if total is not None else len(out), "page": page, "size": size,
            "areas": [{"key": k, "label": lbl, "count": counts.get(k, 0)} for k, lbl in AREAS], "people": [{"email": e, "name": names.get(e, e)} for e in sorted(people, key=lambda x: names.get(x, x))]}
