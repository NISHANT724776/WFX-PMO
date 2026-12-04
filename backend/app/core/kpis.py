"""Weekly visibility: task closures, the weekly logs (customer update and management review) and the dashboard KPIs built from them.

The three questions the KPIs answer:
  1. Is the team doing the work?          closures this week, with proof, on time; overdue by person
  2. Are the mails going out, with proof? customer updates sent on time, delivered, with attachments
  3. Is management doing its part?        reviews done in time, escalations handled, notices read, decisions not left open
"""
import csv
import io
import uuid
from collections import Counter
from datetime import date, datetime, timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import accessible_project_ids
from app.db.base import utcnow
from app.models import Customer, HierarchyTeamLevel, HierarchyTeamMember, Notification, OutboundEmail, Project, TaskClosure, TaskEscalation, User, WeeklyLog, WorkItem, WorkItemPerson
from app.models.workspace import Attachment

MAX_FILES, MAX_BYTES = 15, 15 * 1024 * 1024  # what one weekly mail may carry
OPEN = ("DRAFT", "ACTIVE", "ON_HOLD")  # every project that is not closed counts: a project in Draft is still being worked on


def monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _responsible(db: Session, w: WorkItem) -> list[str]:
    ids = {str(x) for x in db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible"))}
    if w.responsible_user_id:
        ids.add(str(w.responsible_user_id))
    return sorted(ids)


# ------------------------------------------------------------------------------------------------ 1. a closure is recorded
def record_closure(db: Session, user: User, project: Project, w: WorkItem, added_remarks: str) -> TaskClosure:
    """Called when a task becomes Done (from any screen). Keeps who closed it, when, whether it was on time and the proof given."""
    files = db.scalar(select(func.count()).select_from(Attachment).where(Attachment.entity_type == "work_item", Attachment.entity_id == w.id)) or 0
    due = w.revised_finish or w.planned_finish
    on = w.actual_finish or date.today()
    row = TaskClosure(work_item_id=w.id, project_id=project.id, customer_id=project.customer_id, product_id=w.product_id, closed_by=user.id, closed_on=on,
                      due_date=due, on_time=(on <= due) if due else None, remarks=added_remarks or None, files=files, responsible_ids=_responsible(db, w))
    db.add(row)
    return row


def _scope(db: Session, user: User, customer_id: uuid.UUID | None) -> list[Project]:
    allowed = accessible_project_ids(db, user)
    q = select(Project).where(Project.status.in_(OPEN))
    if allowed is not None:
        q = q.where(Project.id.in_(allowed))
    if customer_id:
        q = q.where(Project.customer_id == customer_id)
    return list(db.scalars(q))


def closures(db: Session, projects: list[Project], a: date, b: date) -> list[dict]:
    """Closures in [a, b]: the recorded ones, plus tasks closed before closures were recorded (they count, with whatever proof the task carries)."""
    ids = [p.id for p in projects]
    if not ids:
        return []
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    tasks = {w.id: w for w in db.scalars(select(WorkItem).where(WorkItem.project_id.in_(ids), WorkItem.kind == "task", WorkItem.deleted_at.is_(None)))}
    proj = {p.id: p for p in projects}
    out, seen = [], set()
    latest: dict[uuid.UUID, TaskClosure] = {}  # a task closed, reopened and closed again counts once (its last closure)
    for c in db.scalars(select(TaskClosure).where(TaskClosure.project_id.in_(ids), TaskClosure.closed_on >= a, TaskClosure.closed_on <= b).order_by(TaskClosure.closed_at)):
        latest[c.work_item_id] = c
    for c in latest.values():
        w = tasks.get(c.work_item_id)
        if w is None:
            continue
        seen.add(c.work_item_id)
        if w.status_category != "done":
            continue  # reopened since: no longer closed
        out.append({"id": str(w.id), "title": w.title, "project_id": str(c.project_id), "project": proj[c.project_id].code, "customer_id": str(c.customer_id) if c.customer_id else None,
                    "product_id": str(c.product_id) if c.product_id else None, "closed_on": c.closed_on.isoformat(), "due": c.due_date.isoformat() if c.due_date else None,
                    "on_time": c.on_time, "remarks": c.remarks, "files": c.files, "by": names.get(c.closed_by, "someone"),
                    "people": [names.get(uuid.UUID(x), "someone") for x in (c.responsible_ids or [])], "proof": bool((c.remarks or "").strip()) and c.files > 0})
    older = [w for w in tasks.values() if w.id not in seen and w.status_category == "done" and w.actual_finish and a <= w.actual_finish <= b]
    if older:
        files = dict(db.execute(select(Attachment.entity_id, func.count()).where(Attachment.entity_type == "work_item", Attachment.entity_id.in_([w.id for w in older])).group_by(Attachment.entity_id)).all())
        for w in older:
            due = w.revised_finish or w.planned_finish
            n = files.get(w.id, 0)
            out.append({"id": str(w.id), "title": w.title, "project_id": str(w.project_id), "project": proj[w.project_id].code, "customer_id": str(proj[w.project_id].customer_id),
                        "product_id": str(w.product_id) if w.product_id else None, "closed_on": w.actual_finish.isoformat(), "due": due.isoformat() if due else None,
                        "on_time": (w.actual_finish <= due) if due else None, "remarks": w.remarks, "files": n, "by": w.owner_name or "someone",
                        "people": [names.get(uuid.UUID(x), "someone") for x in _responsible(db, w)], "proof": bool((w.remarks or "").strip()) and n > 0})
    return out


# ------------------------------------------------------------------------------------------------ 2. weekly logs
def management_users(db: Session, project: Project) -> list[User]:
    """The project's management: levels of its WFX team marked Management; with none marked, its top level; with no team, the project owner."""
    from app.core import project_tree as pt

    if pt.has_tree(db, project.id):  # the project tree: the top person of each WFX branch
        top = pt.heads(db, project.id, "wfx")
        return list(db.scalars(select(User).where(User.id.in_(top)))) if top else []
    ids: list[uuid.UUID] = []
    if project.team_id:
        levels = list(db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == project.team_id).order_by(HierarchyTeamLevel.position)))
        marked = [lv for lv in levels if lv.is_management]
        for lv in marked or levels:
            ids += list(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id)))
            if ids and not marked:
                break  # the top level that has people
    if not ids and project.manager_id:
        ids = [project.manager_id]
    return [u for u in db.scalars(select(User).where(User.id.in_(ids), User.status == "ACTIVE"))] if ids else []


def customer_management(db: Session, customer: Customer) -> list[User]:
    """The customer's management: the top person of each customer branch in its projects' trees; else the levels of its customer team marked Management, else its top level."""
    from app.core import project_tree as pt

    top: set = set()
    for pid in db.scalars(select(Project.id).where(Project.customer_id == customer.id, Project.status.in_(OPEN))):
        top |= pt.heads(db, pid, "customer")
    if top:
        return list(db.scalars(select(User).where(User.id.in_(top))))
    if not customer.customer_team_id:
        return []
    levels = list(db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == customer.customer_team_id).order_by(HierarchyTeamLevel.position)))
    marked = [lv for lv in levels if lv.is_management] or levels[:1]
    ids = [uid for lv in marked for uid in db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id))]
    return list(db.scalars(select(User).where(User.id.in_(ids), User.status == "ACTIVE"))) if ids else []


def build_summary(db: Session, customer: Customer, week_start: date) -> dict:
    projects = list(db.scalars(select(Project).where(Project.customer_id == customer.id, Project.status.in_(OPEN))))
    end = week_start + timedelta(days=6)
    nxt_a, nxt_b = end + timedelta(days=1), end + timedelta(days=7)
    done = closures(db, projects, week_start, end)
    per = []
    for p in projects:
        open_ = [w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task", WorkItem.deleted_at.is_(None))) if w.status_category not in ("done", "cancelled")]
        due = lambda w: w.revised_finish or w.planned_finish  # noqa: E731
        start = lambda w: w.revised_start or w.planned_start or due(w)  # noqa: E731
        slipped = [w for w in open_ if due(w) and due(w) <= end]
        coming = [w for w in open_ if due(w) and start(w) and start(w) <= nxt_b and due(w) >= nxt_a]
        per.append({"project": p.code, "name": p.name, "closed": sum(1 for c in done if c["project_id"] == str(p.id)), "slipped": len(slipped), "next_week": len(coming),
                    "slipped_tasks": [{"title": w.title, "due": due(w).isoformat()} for w in sorted(slipped, key=due)[:15]],
                    "next_tasks": [{"title": w.title, "due": due(w).isoformat()} for w in sorted(coming, key=due)[:15]]})
    return {"week_start": week_start.isoformat(), "week_end": end.isoformat(), "customer": customer.name, "closed": done, "projects": per,
            "totals": {"closed": len(done), "with_proof": sum(1 for c in done if c["proof"]), "slipped": sum(x["slipped"] for x in per), "next_week": sum(x["next_week"] for x in per)}}


def draft_logs(db: Session, week_start: date, customer_id: uuid.UUID | None = None) -> list[WeeklyLog]:
    """Makes (or refreshes, while still a draft) both weekly logs for every customer with an active project."""
    q = select(Customer).where(Customer.id.in_(select(Project.customer_id).where(Project.status.in_(OPEN))))
    if customer_id:
        q = q.where(Customer.id == customer_id)
    out = []
    for c in db.scalars(q):
        summary = build_summary(db, c, week_start)
        for kind in ("customer_update", "management_review"):
            log = db.scalar(select(WeeklyLog).where(WeeklyLog.kind == kind, WeeklyLog.customer_id == c.id, WeeklyLog.week_start == week_start))
            if log is None:
                log = WeeklyLog(kind=kind, customer_id=c.id, week_start=week_start, status="draft", attachments=0, decision_open=False)
                db.add(log)
            if log.status == "draft":
                log.summary = summary
            out.append(log)
    db.flush()
    return out


def _csv(summary: dict) -> bytes:
    b = io.StringIO()
    wr = csv.writer(b)
    wr.writerow(["Project", "Task", "Closed on", "Due", "On time", "Closed by", "Remarks", "Files"])
    for c in summary.get("closed", []):
        wr.writerow([c["project"], c["title"], c["closed_on"], c["due"] or "", "yes" if c["on_time"] else ("no" if c["on_time"] is False else ""), c["by"], (c["remarks"] or "").replace("\n", " / "), c["files"]])
    return ("﻿" + b.getvalue()).encode("utf-8")


def recipients(db: Session, log: WeeklyLog) -> list[User | str]:
    from app.core.escalation import customer_recipients

    c = db.get(Customer, log.customer_id)
    projects = list(db.scalars(select(Project).where(Project.customer_id == log.customer_id, Project.status.in_(OPEN))))
    if log.kind == "customer_update":  # the customer's people, and our project owners in copy
        mails: list[User | str] = list(customer_recipients(db, c))
        mails += [u for p in projects if p.manager_id and (u := db.get(User, p.manager_id)) is not None]
    else:  # management on both sides
        mails = [u for p in projects for u in management_users(db, p)] + customer_management(db, c)
    seen, out = set(), []
    for m in mails:
        key = (m.email if isinstance(m, User) else m).lower()
        if key not in seen:
            seen.add(key)
            out.append(m)
    return out


def send_log(db: Session, log: WeeklyLog, user: User, note: str | None) -> dict:
    """Freezes the log, attaches the proof files of last week's closed tasks (and a CSV of them), and e-mails it. Every mail is kept in the outbox."""
    from app.core.escalation import notify, queue_email
    from app.core.storage import get_storage

    c = db.get(Customer, log.customer_id)
    log.summary = build_summary(db, c, log.week_start)
    log.note = (note or "").strip() or log.note
    files: list[tuple[str, bytes, str]] = [(f"{'update' if log.kind == 'customer_update' else 'review'}-{c.name[:30]}-{log.week_start.isoformat()}.csv".replace(" ", "_"), _csv(log.summary), "text/csv")]
    if log.kind == "customer_update":
        ids = [uuid.UUID(x["id"]) for x in log.summary["closed"]]
        size = 0
        for a in db.scalars(select(Attachment).where(Attachment.entity_type == "work_item", Attachment.entity_id.in_(ids)).order_by(Attachment.created_at)) if ids else []:
            path = get_storage().path(a.storage_name)
            if len(files) > MAX_FILES or not path.exists() or size + a.size_bytes > MAX_BYTES:
                continue
            files.append((a.filename, path.read_bytes(), a.content_type or "application/octet-stream"))
            size += a.size_bytes
    t = log.summary["totals"]
    head = (f"Weekly update · {c.name} · week of {log.week_start:%d %b %Y}" if log.kind == "customer_update" else f"Management review · {c.name} · week of {log.week_start:%d %b %Y}")
    lines = [head, ""]
    if log.note:
        lines += [log.note, ""]
    lines.append(f"Closed: {t['closed']} task(s), {t['with_proof']} with remarks and files. Slipped: {t['slipped']}. Planned next week: {t['next_week']}.")
    lines.append("")
    for x in log.summary["closed"][:40]:
        lines.append(f"  - {x['project']} · {x['title']} (closed {x['closed_on']}{', on time' if x['on_time'] else (', late' if x['on_time'] is False else '')}){': ' + x['remarks'].splitlines()[-1] if x['remarks'] else ''}")
    from app.core.effort import project_effort

    eff_lines = []
    for pr in db.scalars(select(Project).where(Project.customer_id == log.customer_id, Project.status.in_(OPEN)).order_by(Project.code)):
        e = project_effort(db, pr, date.today(), detail=False)
        t, k = e["totals"], e["kpis"]
        if e["budget_md"] or e["logged"]:
            used = f"{t['actual_md']:g} of {e['budget_md']:g} man-days used ({k['used_pct']}%)" if e["budget_md"] and k["used_pct"] is not None else f"{t['actual_md']:g} man-days spent"
            eff_lines.append(f"  - {pr.code}: {used}, forecast {t['forecast_md']:g}" + (f" ({k['variance_pct']:+d}% against {'the budget' if e['budget_md'] else 'the plan'})" if k["variance_pct"] is not None else ""))
    if eff_lines:
        lines += ["", "Effort"] + eff_lines
    for p in log.summary["projects"]:
        if p["slipped_tasks"]:
            lines += ["", f"{p['project']}: slipped"] + [f"  - {s['title']} (due {s['due']})" for s in p["slipped_tasks"]]
    to = recipients(db, log)
    for r in to:
        addr = r.email if isinstance(r, User) else r
        queue_email(db, addr, head, "\n".join(lines), log.kind, None, files, log.id)
        if isinstance(r, User) and log.kind == "management_review":
            notify(db, r, "weekly", f"Please review: {head}", "Open the dashboard's KPIs tab and mark it reviewed, with any decision needed.", "/?tab=kpis", None)
    log.status, log.sent_at, log.sent_by = "sent", utcnow(), user.id
    log.recipients = [(r.email if isinstance(r, User) else r) for r in to]
    log.attachments = len(files)
    db.flush()
    return {"sent_to": len(to), "attachments": len(files)}


def review_log(db: Session, log: WeeklyLog, user: User, comment: str | None, decision_open: bool) -> WeeklyLog:
    log.status, log.reviewed_at, log.reviewed_by = "reviewed", utcnow(), user.id
    log.review_comment = (comment or "").strip() or None
    log.decision_open = decision_open
    return log


def log_out(db: Session, log: WeeklyLog) -> dict:
    names = lambda uid: (u.full_name if (u := db.get(User, uid)) else None) if uid else None  # noqa: E731
    mails = list(db.scalars(select(OutboundEmail).where(OutboundEmail.weekly_log_id == log.id)))
    return {"id": str(log.id), "kind": log.kind, "customer_id": str(log.customer_id), "customer": (c.name if (c := db.get(Customer, log.customer_id)) else ""), "week_start": log.week_start.isoformat(),
            "status": log.status, "summary": log.summary, "note": log.note, "sent_at": log.sent_at, "sent_by": names(log.sent_by), "recipients": log.recipients or [], "attachments": log.attachments,
            "reviewed_at": log.reviewed_at, "reviewed_by": names(log.reviewed_by), "review_comment": log.review_comment, "decision_open": log.decision_open,
            "mails": {"total": len(mails), "sent": sum(1 for m in mails if m.status == "sent"), "failed": sum(1 for m in mails if m.status == "failed"), "not_configured": sum(1 for m in mails if m.status == "not_configured")}}


# ------------------------------------------------------------------------------------------------ 3. the KPIs
def _k(key: str, group: str, label: str, n: int | None, total: int | None, hint: str, items: list | None = None, unit: str = "pct", note: str | None = None) -> dict:
    pct = round(n * 100 / total) if (n is not None and total) else None
    return {"key": key, "group": group, "label": label, "value": n, "total": total, "pct": pct, "unit": unit, "hint": hint, "items": (items or [])[:200], "note": note}


def compute(db: Session, user: User, customer_id: uuid.UUID | None, week: date | None) -> dict:
    today = date.today()
    a = monday(week or today)
    b = a + timedelta(days=6)
    projects = _scope(db, user, customer_id)
    pids = [p.id for p in projects]
    cids = {p.customer_id for p in projects}
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    tasks = list(db.scalars(select(WorkItem).where(WorkItem.project_id.in_(pids), WorkItem.kind == "task", WorkItem.deleted_at.is_(None)))) if pids else []
    code = {p.id: p.code for p in projects}
    item = lambda w, extra="": {"id": str(w.id), "project_id": str(w.project_id), "title": w.title, "sub": f"{code.get(w.project_id, '')}{' · ' + extra if extra else ''}"}  # noqa: E731
    due = lambda w: w.revised_finish or w.planned_finish  # noqa: E731

    # --- team
    done = closures(db, projects, a, min(b, today))
    planned = [w for w in tasks if due(w) and a <= due(w) <= b]
    planned_done = [w for w in planned if w.status_category == "done"]
    with_proof = [c for c in done if c["proof"]]
    timed = [c for c in done if c["on_time"] is not None]
    on_time = [c for c in timed if c["on_time"]]
    # overdue: the same rule as the Plan and the overdue tiles (the project's grace days, archived tasks left out)
    from app.modules.planning.delays import assess

    from app.modules.planning.delays import task_grace

    pmap = {p.id: p for p in projects}
    late = [w for w in tasks if w.archived_at is None and assess(w.planned_start, w.planned_finish, w.revised_start, w.revised_finish, w.status_category,
                                                                w.actual_start, w.actual_finish, today, task_grace(w, pmap.get(w.project_id))).overdue]
    by_user: Counter = Counter()
    for w in late:
        for uid in _responsible(db, w) or [None]:
            by_user[names.get(uuid.UUID(uid)) if uid else "Nobody"] += 1
    citem = lambda c: {"id": c["id"], "project_id": c["project_id"], "title": c["title"], "sub": f"{c['project']} · closed {c['closed_on']} by {c['by']}" + (" · no proof" if not c["proof"] else "")}  # noqa: E731
    team = [
        _k("planned_closed", "team", "Planned this week, closed", len(planned_done), len(planned), "Tasks due this week that are Done ÷ tasks due this week", [item(w, "Done" if w.status_category == "done" else f"due {due(w):%d %b}") for w in planned]),
        _k("closed_proof", "team", "Closed with proof", len(with_proof), len(done), "Closures this week with closing remarks and at least one file ÷ all closures this week", [citem(c) for c in done]),
        _k("on_time", "team", "Closed on time", len(on_time), len(timed), "Closures on or before their due date ÷ closures that had a due date", [citem(c) for c in timed]),
        _k("overdue", "team", "Overdue now", len(late), len(tasks) - sum(1 for w in tasks if w.status_category in ("done", "cancelled")), "Open tasks past their due date ÷ open tasks",
           [item(w, f"due {due(w):%d %b}") for w in sorted(late, key=due)], note=", ".join(f"{n} {k}" for k, n in by_user.most_common(3)) or None),
    ]

    # --- mails (the logs sent during this week cover the week before)
    prev = a - timedelta(days=7)
    logs = list(db.scalars(select(WeeklyLog).where(WeeklyLog.week_start == prev, WeeklyLog.customer_id.in_(cids)))) if cids else []
    upd = [l for l in logs if l.kind == "customer_update"]
    sent_ok = [l for l in upd if l.sent_at and l.sent_at.date() <= a + timedelta(days=1)]  # by Tuesday
    mails = list(db.scalars(select(OutboundEmail).where(OutboundEmail.weekly_log_id.in_([l.id for l in logs])))) if logs else []
    delivered = [m for m in mails if m.status == "sent"]
    with_files = [m for m in mails if m.attachment_count > 0]
    smtp = any(m.status != "not_configured" for m in mails) or not mails
    cname = {c.id: c.name for c in db.scalars(select(Customer).where(Customer.id.in_(cids)))} if cids else {}
    litem = lambda l, extra: {"id": str(l.id), "project_id": None, "title": f"{cname.get(l.customer_id, '')} · {'customer update' if l.kind == 'customer_update' else 'management review'}", "sub": extra}  # noqa: E731
    mail = [
        _k("updates_on_time", "mail", "Customer updates sent on time", len(sent_ok), len(cids), f"Customers whose update for the week of {prev:%d %b} was sent by Tuesday ÷ customers with active projects",
           [litem(l, f"sent {l.sent_at:%d %b %H:%M}" if l.sent_at else "not sent yet") for l in upd]),
        _k("mails_delivered", "mail", "Mails delivered", len(delivered), len(mails), "Weekly-log e-mails the mail server accepted ÷ weekly-log e-mails",
           [{"id": str(m.id), "project_id": None, "title": m.to_email, "sub": f"{m.subject} · {m.status.replace('_', ' ')}"} for m in mails],
           note=None if smtp else "E-mail sending is not configured, so nothing leaves the outbox yet"),
        _k("mails_with_files", "mail", "Mails with proof attached", len(with_files), len(mails), "Weekly-log e-mails carrying at least one file ÷ weekly-log e-mails",
           [{"id": str(m.id), "project_id": None, "title": m.to_email, "sub": f"{m.attachment_count} file(s)"} for m in mails]),
    ]

    # --- management
    reviews = [l for l in logs if l.kind == "management_review" and l.sent_at]
    in_time = [l for l in reviews if l.reviewed_at and (l.reviewed_at - l.sent_at) <= timedelta(days=2)]
    since = today - timedelta(days=30)
    esc = list(db.scalars(select(TaskEscalation).where(TaskEscalation.project_id.in_(pids), TaskEscalation.at >= datetime.combine(since, datetime.min.time())))) if pids else []
    esc_tasks = {e.work_item_id for e in esc}
    by_id = {w.id: w for w in tasks}
    handled = [t for t in esc_tasks if t in by_id and by_id[t].status_category == "done"]
    mgmt = {u.id for p in projects for u in management_users(db, p)}
    notes = list(db.scalars(select(Notification).where(Notification.user_id.in_(mgmt), Notification.kind.in_(("escalation", "digest", "delay5")), Notification.created_at >= datetime.combine(since, datetime.min.time())))) if mgmt else []
    read = [n for n in notes if n.read_at]
    open_dec = list(db.scalars(select(WeeklyLog).where(WeeklyLog.customer_id.in_(cids), WeeklyLog.decision_open.is_(True), WeeklyLog.reviewed_at <= datetime.combine(today - timedelta(days=14), datetime.min.time())))) if cids else []
    management = [
        _k("reviews_in_time", "management", "Reviews done in time", len(in_time), len(reviews), "Management reviews marked Reviewed within 2 days of being sent ÷ reviews sent",
           [litem(l, f"reviewed {l.reviewed_at:%d %b} by {names.get(l.reviewed_by, '?')}" if l.reviewed_at else "not reviewed yet") for l in reviews]),
        _k("escalations_handled", "management", "Escalations handled", len(handled), len(esc_tasks), "Tasks escalated in the last 30 days that are now Done ÷ tasks escalated",
           [item(by_id[t], "Done" if by_id[t].status_category == "done" else f"step {by_id[t].escalation_step}") for t in esc_tasks if t in by_id]),
        _k("notices_read", "management", "Management reading notices", len(read), len(notes), "Escalation, 5-day delay and digest notices to management (30 days) that were opened ÷ sent",
           [{"id": str(n.id), "project_id": str(n.project_id) if n.project_id else None, "title": n.title, "sub": f"{names.get(n.user_id, '')} · {'read' if n.read_at else 'unread'}"} for n in notes]),
        _k("open_decisions", "management", "Decisions open over 2 weeks", len(open_dec), None, "Reviews that asked for a decision more than 14 days ago and still have it open",
           [litem(l, (l.review_comment or "")[:80]) for l in open_dec], unit="count"),
    ]

    # --- overall
    from app.modules.dashboards import insight, metrics

    ins = [insight.project_insight(db, metrics.load(db, p, today), with_radar=False) for p in projects]
    green = [i for i in ins if i["health"]["light"] == "green"]
    overall_pct = insight.weighted_progress(ins)  # the same roll-up as the Home portfolio
    month_a, month_b = date(today.year, today.month, 1), (date(today.year + today.month // 12, today.month % 12 + 1, 1) - timedelta(days=1))
    ms = list(db.scalars(select(WorkItem).where(WorkItem.project_id.in_(pids), WorkItem.kind == "milestone", WorkItem.deleted_at.is_(None)))) if pids else []
    ms_due = [m for m in ms if due(m) and month_a <= due(m) <= month_b]
    ms_hit = [m for m in ms_due if m.status_category == "done"]
    escalated_now = [w for w in tasks if w.escalation_step and w.status_category not in ("done", "cancelled")]
    overall = [
        _k("on_track", "overall", "Projects on track", len(green), len(ins), "Projects with a green health ÷ active projects", [{"id": i["project"]["id"], "project_id": i["project"]["id"], "title": i["project"]["name"], "sub": i["health"]["light"]} for i in ins]),
        _k("progress", "overall", "Progress", overall_pct, 100, "Done plus half of what is in progress, over every dated item of the active projects (the same rule as each project)", unit="pct_value"),
        _k("milestones_month", "overall", "Milestones met this month", len(ms_hit), len(ms_due), "Milestones due this month that are Done ÷ milestones due this month", [item(m, f"due {due(m):%d %b}") for m in ms_due]),
        _k("escalated_open", "overall", "Escalated tasks open", len(escalated_now), None, "Open tasks that have moved up the hierarchy because they are late", [item(w, f"step {w.escalation_step}") for w in escalated_now], unit="count"),
    ]
    # --- the project manager's two evaluation criteria, per project: the weekly customer update and the management project review
    by_cust = {}
    for l in logs:
        by_cust.setdefault(l.customer_id, {})[l.kind] = l
    pm_rows = []
    for p in sorted(projects, key=lambda x: x.code):
        ls = by_cust.get(p.customer_id, {})
        upd_l, rev_l = ls.get("customer_update"), ls.get("management_review")
        upd_ok = bool(upd_l and upd_l.sent_at and upd_l.sent_at.date() <= a + timedelta(days=1))
        rev_ok = bool(rev_l and rev_l.sent_at and rev_l.reviewed_at and (rev_l.reviewed_at - rev_l.sent_at) <= timedelta(days=2))
        tot = (upd_l.summary or {}).get("totals", {}) if upd_l else {}
        owner = db.get(User, p.manager_id) if p.manager_id else None
        pm_rows.append({
            "project_id": str(p.id), "project": p.code, "project_name": p.name, "status": p.status, "customer": cname.get(p.customer_id, ""),
            "pm": owner.full_name if owner else None, "pm_active": bool(owner and owner.status == "ACTIVE"),
            "update": {"status": upd_l.status if upd_l else "missing", "sent_at": upd_l.sent_at.isoformat() if upd_l and upd_l.sent_at else None, "on_time": upd_ok,
                       "sent_by": names.get(upd_l.sent_by) if upd_l and upd_l.sent_by else None, "files": max(0, (upd_l.attachments or 0) - 1) if upd_l and upd_l.sent_at else 0,
                       "closed": tot.get("closed", 0), "with_proof": tot.get("with_proof", 0)},
            "review": {"status": rev_l.status if rev_l else "missing", "sent_at": rev_l.sent_at.isoformat() if rev_l and rev_l.sent_at else None,
                       "reviewed_at": rev_l.reviewed_at.isoformat() if rev_l and rev_l.reviewed_at else None, "reviewed_by": names.get(rev_l.reviewed_by) if rev_l and rev_l.reviewed_by else None,
                       "in_time": rev_ok, "comment": rev_l.review_comment if rev_l else None, "decision_open": bool(rev_l and rev_l.decision_open)},
            "score": int(upd_ok) + int(rev_ok)})
    return {"week_start": a.isoformat(), "week_end": b.isoformat(), "logs_week": prev.isoformat(), "projects": len(projects),
            "statuses": dict(Counter(p.status for p in projects)), "pm_evaluation": pm_rows,
            "groups": {"team": team, "mail": mail, "management": management, "overall": overall}}


# ------------------------------------------------------------------------------------------------ 4. the weekly table: Customer | Tasks | Team | Management
def weekly_table(db: Session, user: User, customer_id: uuid.UUID | None, week: date | None) -> dict:
    """One row per customer for the week the logs cover (last week by default): the tasks closed (by milestone, with their remarks and files), the teams
    on both sides with the customer update's note and what it carried, and management on both sides with the review's comment and what it carried."""
    from app.models import HierarchyTeam, ProjectPhase
    from app.models.org import OrgDepartment, OrgNode, OrgTeam

    wk = monday(week) if week else monday(date.today()) - timedelta(days=7)
    by_cust: dict = {}
    for p in _scope(db, user, customer_id):
        by_cust.setdefault(p.customer_id, []).append(p)
    rows = []
    for cid, ps in by_cust.items():
        c = db.get(Customer, cid)
        if c is None:
            continue
        logs = {l.kind: l for l in db.scalars(select(WeeklyLog).where(WeeklyLog.customer_id == cid, WeeklyLog.week_start == wk))}
        done = closures(db, ps, wk, wk + timedelta(days=6))
        ids = [uuid.UUID(x["id"]) for x in done]
        tasks = {str(w.id): w for w in db.scalars(select(WorkItem).where(WorkItem.id.in_(ids)))} if ids else {}
        phases = {ph.id: ph.name for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id.in_([p.id for p in ps])))}
        files: dict = {}
        if ids:
            for a in db.scalars(select(Attachment).where(Attachment.entity_type == "work_item", Attachment.entity_id.in_(ids)).order_by(Attachment.created_at)):
                files.setdefault(str(a.entity_id), []).append({"id": str(a.id), "name": a.filename, "project_id": str(a.project_id)})
        groups: dict = {}
        for x in done:
            w = tasks.get(x["id"])
            groups.setdefault(phases.get(w.phase_id, "No milestone") if w and w.phase_id else "No milestone", []).append({**x, "files_list": files.get(x["id"], [])})
        teams = []
        for p in ps:  # the project's own teams (Departments → Teams), then the hierarchy teams of both sides
            for t, d in db.execute(select(OrgTeam, OrgDepartment).join(OrgDepartment, OrgDepartment.id == OrgTeam.department_id).where(OrgTeam.project_id == p.id).order_by(OrgDepartment.position, OrgTeam.position)).all():
                teams.append({"name": t.name, "side": "customer" if d.name.strip().lower() == "customer" else "wfx", "where": f"{p.code} · {d.name}"})
            for n in db.scalars(select(OrgNode).where(OrgNode.project_id == p.id, OrgNode.team_id.is_(None), OrgNode.parent_id.is_(None)).order_by(OrgNode.position)):
                who = db.get(User, n.user_id).full_name if n.user_id and db.get(User, n.user_id) else None
                teams.append({"name": f"Team {who}" if who else n.designation, "side": "wfx", "where": f"{p.code} · project tree"})
            if getattr(p, "team_id", None) and (ht := db.get(HierarchyTeam, p.team_id)):
                teams.append({"name": ht.name, "side": "wfx", "where": "WFX hierarchy"})
        if c.wfx_team_id and (ht := db.get(HierarchyTeam, c.wfx_team_id)):
            teams.append({"name": ht.name, "side": "wfx", "where": "WFX hierarchy"})
        if c.customer_team_id and (ct := db.get(HierarchyTeam, c.customer_team_id)):
            teams.append({"name": ct.name, "side": "customer", "where": "Customer hierarchy"})
        seen, uniq = set(), []
        for t in teams:
            if (t["name"].lower(), t["side"]) not in seen:
                seen.add((t["name"].lower(), t["side"]))
                uniq.append(t)
        mg = [{"name": u.full_name, "side": "wfx"} for p in ps for u in management_users(db, p)] + [{"name": u.full_name, "side": "customer"} for u in customer_management(db, c)]
        mg = list({(m["name"], m["side"]): m for m in mg}.values())
        all_files = [f for x in done for f in files.get(x["id"], [])]

        def side(l, remark):
            return {"log_id": str(l.id) if l else None, "status": l.status if l else "missing", "sent_at": l.sent_at.isoformat() if l and l.sent_at else None,
                    "remarks": remark, "recipients": (l.recipients or []) if l else [], "attachments": (l.attachments or 0) if l and l.sent_at else 0}
        upd, rev = logs.get("customer_update"), logs.get("management_review")
        rv_by = db.get(User, rev.reviewed_by) if rev and rev.reviewed_by else None
        rows.append({"customer_id": str(cid), "customer": c.name, "projects": [{"id": str(p.id), "code": p.code} for p in ps],
                     "tasks": [{"milestone": k, "count": len(v), "items": v} for k, v in groups.items()], "closed": len(done), "with_proof": sum(1 for x in done if x["proof"]),
                     "teams": uniq, "management": mg, "files": all_files,
                     "team_mail": side(upd, upd.note if upd else None),
                     "management_mail": {**side(rev, rev.review_comment if rev else None), "reviewed_by": rv_by.full_name if rv_by else None,
                                         "reviewed_at": rev.reviewed_at.isoformat() if rev and rev.reviewed_at else None, "decision_open": bool(rev and rev.decision_open)}})
    rows.sort(key=lambda r: r["customer"].lower())
    return {"week_start": wk.isoformat(), "week_end": (wk + timedelta(days=6)).isoformat(), "rows": rows, "customers": len(rows),
            "update_sent": sum(1 for r in rows if r["team_mail"]["sent_at"]), "review_sent": sum(1 for r in rows if r["management_mail"]["sent_at"]),
            "review_done": sum(1 for r in rows if r["management_mail"]["status"] == "reviewed")}
