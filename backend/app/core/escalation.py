"""Delay escalation.

A task is DELAYED once today is past its due date plus the project's grace days (counted in working days of the project calendar).
Once a day (18:00 by default) every delayed task of an ACTIVE project is moved ONE level up the project's hierarchy team:
  * the person on the level above becomes the owner, the previous owner stays on the task as a helper;
  * everyone on that level gets an in-app notification and an e-mail; the previous holder and the task's notification user are told too;
  * a task held by the Customer also e-mails the customer's addresses (contact + the extra notification e-mails).
Every `escalation_step_days` working days later, if it is still delayed, it moves up one more level. It stops at the top level.
When a task is finished, or its date is revised so it is no longer delayed, its escalation state is cleared.
On Mondays (09:00 by default) the people on the top level get a digest of what is delayed.
"""
from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.calendars import project_workcal
from app.api.hierarchy import level_map, team_users
from app.config import get_settings
from app.core import mail
from app.core import workdays as wd
from app.db.base import utcnow
from app.models import (
    Customer, HierarchyTeamLevel, HierarchyTeamMember, Notification, OutboundEmail, Project, TaskEscalation, User, WorkItem, WorkItemAssignee, WorkItemPerson,
)

log = logging.getLogger("wfx.escalation")
CLOSED = ("done", "cancelled")


@dataclass
class Level:
    rank: int
    name: str
    user_ids: list[uuid.UUID]


# ------------------------------------------------------------------------------------------------ mail and notifications
def queue_email(db: Session, to: str, subject: str, body: str, kind: str, notification_id: uuid.UUID | None = None,
                attachments: list[tuple[str, bytes, str]] | None = None, weekly_log_id: uuid.UUID | None = None) -> OutboundEmail:
    """Records the message (with how many files go with it), then tries to send it. Without SMTP it stays 'not_configured' and can be read in the outbox."""
    row = OutboundEmail(to_email=to, subject=subject[:300], body=body, kind=kind, notification_id=notification_id, attachment_count=len(attachments or []), weekly_log_id=weekly_log_id)
    ok = mail.send(to, subject, body, attachments)
    row.status = "sent" if ok else ("failed" if get_settings().smtp_host else "not_configured")
    row.sent_at = utcnow() if ok else None
    db.add(row)
    return row


def notify(db: Session, user: User, kind: str, title: str, body: str, link: str | None, project_id: uuid.UUID | None, work_item_id: uuid.UUID | None = None) -> Notification:
    from app.core import notify_prefs

    prefs = notify_prefs.load(db, user.id)
    n = Notification(user_id=user.id, kind=kind, title=title[:300], body=body, link=link, project_id=project_id, work_item_id=work_item_id)
    if not notify_prefs.wants(prefs, kind, "app"):
        n.read_at = utcnow()  # muted in the app: kept in the history, no badge
    db.add(n)
    db.flush()
    if user.email and user.status == "ACTIVE" and notify_prefs.wants(prefs, kind, "email"):
        queue_email(db, user.email, title, f"{body}\n\nOpen: {get_settings().frontend_url}{link}" if link else body, kind, n.id)
    if getattr(user, "whatsapp_number", None) and user.status == "ACTIVE" and notify_prefs.wants(prefs, kind, "whatsapp"):
        from app.core.whatsapp import queue_whatsapp

        queue_whatsapp(db, user.whatsapp_number, f"{title}\n{body}"[:1000], kind, n.id)
    return n


def _real(addr: str | None) -> bool:
    a = (addr or "").strip().lower()
    return bool(a) and "@" in a and not a.endswith("@placeholder.invalid") and "needs-email" not in a


def customer_recipients(db: Session, customer: Customer | None) -> list[str]:
    """Who on the customer side hears about the customer's own delays: the people on the customer's hierarchy team (set on the customer, or from a
    project's Hierarchy page), then any older contact e-mail and extra notification addresses the customer still has. Each address once."""
    if customer is None:
        return []
    out: list[str] = []
    from app.core import project_tree as pt

    tree_ids = set()
    for pid in db.scalars(select(Project.id).where(Project.customer_id == customer.id, Project.status.in_(("DRAFT", "ACTIVE", "ON_HOLD")))):
        tree_ids |= pt.side_people(db, pid, "customer")  # the customer side of each project's tree
    if tree_ids:
        out += [u.email.strip().lower() for u in db.scalars(select(User).where(User.id.in_(tree_ids), User.status == "ACTIVE").order_by(User.full_name)) if _real(u.email)]
    if customer.customer_team_id:
        ids = list(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.team_id == customer.customer_team_id)))
        if ids:
            out += [u.email.strip().lower() for u in db.scalars(select(User).where(User.id.in_(ids), User.status == "ACTIVE").order_by(User.full_name)) if _real(u.email)]
    if _real(customer.contact_email):
        out.append(customer.contact_email.strip().lower())
    out += [e.strip().lower() for e in (customer.notification_emails or []) if _real(e)]
    return list(dict.fromkeys(out))


def _customer_addresses(db: Session, project: Project) -> list[str]:
    return customer_recipients(db, db.get(Customer, project.customer_id))


# ------------------------------------------------------------------------------------------------ who is above whom
def _levels(db: Session, project: Project, lm: dict) -> list[Level]:
    if project.team_id:
        out = []
        for lv in db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == project.team_id).order_by(HierarchyTeamLevel.position)):
            ids = list(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id).order_by(HierarchyTeamMember.position)))
            out.append(Level(lv.position, lv.name, ids))
        return out
    grouped: dict[int, Level] = {}
    for uid, (rank, name) in lm.items():
        grouped.setdefault(rank, Level(rank, name, [])).user_ids.append(uid)
    return [grouped[r] for r in sorted(grouped)]


def _holder(db: Session, w: WorkItem) -> uuid.UUID | None:
    owner = db.scalar(select(WorkItemAssignee.user_id).where(WorkItemAssignee.work_item_id == w.id, WorkItemAssignee.role == "owner"))
    return owner or w.responsible_user_id


def _next_up(db: Session, project: Project, holder: uuid.UUID | None, lm: dict, levels: list[Level]) -> tuple[str, list[uuid.UUID]] | None:
    """The level directly above the holder that has someone active on it. A holder who is on no level goes to the project owner."""
    def active(ids: list[uuid.UUID]) -> list[uuid.UUID]:
        ok = {u.id for u in db.scalars(select(User).where(User.id.in_(ids), User.status == "ACTIVE"))} if ids else set()
        return [i for i in ids if i in ok and i != holder]

    from app.core import project_tree as pt

    if holder is not None and pt.has_tree(db, project.id) and holder in pt.people(db, project.id):  # the project tree: the nearest person above
        return pt.above(db, project.id, holder)
    if holder is None or holder not in lm:
        mgr = [project.manager_id] if project.manager_id and project.manager_id != holder else []
        mgr = active(mgr)
        return ("Project owner", mgr) if mgr else None
    mine = lm[holder][0]
    for lv in sorted((x for x in levels if x.rank < mine), key=lambda x: -x.rank):
        ids = active(lv.user_ids)
        if ids:
            return lv.name, ids
    return None


def _reassign(db: Session, w: WorkItem, new_owner: uuid.UUID) -> None:
    """The new owner takes the task; the earlier owner stays on it as a helper."""
    rows = list(db.scalars(select(WorkItemAssignee).where(WorkItemAssignee.work_item_id == w.id)))
    for r in rows:
        if r.user_id == new_owner:
            r.role = "owner"
        elif r.role == "owner":
            r.role = "helper"
    if not any(r.user_id == new_owner for r in rows):
        db.add(WorkItemAssignee(work_item_id=w.id, user_id=new_owner, role="owner"))
    owner = db.get(User, new_owner)
    w.owner_name = owner.full_name if owner else w.owner_name


def _delay(w: WorkItem, project: Project, cal: wd.WorkCal, today: date) -> dict | None:
    """None when the task is fine; otherwise how late it is. Late = today is past due + grace working days."""
    due = w.revised_finish or w.planned_finish
    if due is None or w.actual_finish or (w.status_category or "") in CLOSED:
        return None
    limit = wd.add_working_days(due, project.delay_grace_days or 0, cal)
    if today <= limit:
        return None
    return {"due": due, "limit": limit, "days_late": (today - due).days}


def _projects(db: Session, only: uuid.UUID | None) -> tuple[list[Project], list[dict]]:
    rows = list(db.scalars(select(Project).where(Project.id == only) if only else select(Project)))
    live, skipped = [], []
    for p in rows:
        if p.status == "ACTIVE":
            live.append(p)
        else:
            skipped.append({"project": p.code, "reason": f"the project is {p.status.replace('_', ' ').capitalize()}, not Active"})
    return live, skipped


# ------------------------------------------------------------------------------------------------ the daily run
def run_escalations(db: Session, today: date, dry_run: bool = False, only_project: uuid.UUID | None = None) -> dict:
    step_days = get_settings().escalation_step_days
    report: dict = {"as_of": today.isoformat(), "dry_run": dry_run, "moved": [], "reset": 0, "at_top": [], "skipped_projects": [], "no_one_above": []}
    projects, report["skipped_projects"] = _projects(db, only_project)
    for p in projects:
        team = team_users(db, p)
        lm = level_map(db, p, team)
        if not lm:
            report["skipped_projects"].append({"project": p.code, "reason": "it has no hierarchy team, so there is nobody above to escalate to"})
            continue
        levels = _levels(db, p, lm)
        cal = project_workcal(db, p)
        names = {u.id: u.full_name for u in team}
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task")):
            info = _delay(w, p, cal, today)
            if info is None:
                if w.escalation_step:
                    report["reset"] += 1
                    if not dry_run:
                        w.escalation_step, w.escalated_at = 0, None
                continue
            if w.escalation_step and w.escalated_at and wd.working_days_between(w.escalated_at, today, cal) < step_days:
                continue  # moved recently: give the new owner time
            holder = _holder(db, w)
            target = _next_up(db, p, holder, lm, levels)
            row = {"project": p.code, "task": w.title, "task_id": str(w.id), "from": names.get(holder) if holder else None, "days_late": info["days_late"], "due": info["due"].isoformat(), "step": w.escalation_step + 1}
            if target is None:
                (report["at_top"] if holder else report["no_one_above"]).append({**row, "note": "already at the top level" if holder else "nobody holds it and the project has no owner"})
                continue
            level_name, ids = target
            row.update(to=[names.get(i) or "?" for i in ids], level=level_name)
            report["moved"].append(row)
            if dry_run:
                continue
            _apply(db, p, w, holder, ids, level_name, info, today, names)
    if not dry_run:
        db.flush()
    return report


def _apply(db: Session, p: Project, w: WorkItem, holder: uuid.UUID | None, ids: list[uuid.UUID], level_name: str, info: dict, today: date, names: dict) -> None:
    _reassign(db, w, ids[0])
    w.escalation_step = (w.escalation_step or 0) + 1
    w.escalated_at = today
    db.add(TaskEscalation(work_item_id=w.id, project_id=p.id, step=w.escalation_step, from_user_id=holder, to_user_id=ids[0], level_name=level_name, days_late=info["days_late"]))
    link = f"/projects/{p.id}?tab=Plan&task={w.id}"
    fact = f"{p.code} · {w.title}\nDue {info['due'].isoformat()}, {info['days_late']} day(s) late (the grace of {p.delay_grace_days or 0} working day(s) has passed).\nHeld by {names.get(holder) or 'nobody'}; escalated to {level_name} (step {w.escalation_step})."
    told: set[uuid.UUID] = set()
    for uid in ids:
        u = db.get(User, uid)
        if u is not None:
            notify(db, u, "escalation", f"Delayed task escalated to you: {w.title}", fact + ("\nIt is now yours; the earlier owner stays on it as a helper." if uid == ids[0] else f"\n{names.get(ids[0])} now owns it."), link, p.id, w.id)
            told.add(uid)
    watchers = list(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "notification")))
    for uid in (holder, *(watchers or [w.notification_user_id])):
        u = db.get(User, uid) if uid and uid not in told else None
        if u is not None:
            notify(db, u, "escalation", f"Task escalated: {w.title}", fact, link, p.id, w.id)
            told.add(uid)
    if (w.responsible_party or "").strip().lower() == "customer":  # a task the customer holds: tell the customer's addresses too
        for addr in _customer_addresses(db, p):
            queue_email(db, addr, f"Delayed task on {p.code}: {w.title}", f"A task held by your team is {info['days_late']} day(s) past its due date ({info['due'].isoformat()}).\n\n{w.title}\nProject: {p.name}\n\nPlease update us.", "escalation")


# ------------------------------------------------------------------------------------------------ Monday digest
def send_weekly_digest(db: Session, today: date, dry_run: bool = False) -> dict:
    report: dict = {"as_of": today.isoformat(), "dry_run": dry_run, "digests": [], "skipped_projects": []}
    projects, report["skipped_projects"] = _projects(db, None)
    per_user: dict[uuid.UUID, list[tuple[Project, list[tuple[WorkItem, dict]]]]] = {}
    for p in projects:
        team = team_users(db, p)
        lm = level_map(db, p, team)
        levels = _levels(db, p, lm) if lm else []
        top = next((lv.user_ids for lv in levels if lv.user_ids), [])
        recipients = top or ([p.manager_id] if p.manager_id else [])
        if not recipients:
            continue
        cal = project_workcal(db, p)
        late = []
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task")):
            info = _delay(w, p, cal, today)
            if info:
                late.append((w, info))
        if not late:
            continue
        late.sort(key=lambda x: -x[1]["days_late"])
        for uid in recipients:
            per_user.setdefault(uid, []).append((p, late))
    for uid, blocks in per_user.items():
        u = db.get(User, uid)
        if u is None or u.status != "ACTIVE":
            continue
        total = sum(len(b[1]) for b in blocks)
        lines = [f"Weekly delay digest, {today.isoformat()}", ""]
        for p, late in blocks:
            lines.append(f"{p.code} · {p.name}: {len(late)} delayed task(s), {sum(1 for w, _ in late if w.escalation_step)} escalated")
            lines += [f"  - {w.title} ({i['days_late']} d late, due {i['due'].isoformat()}{', step ' + str(w.escalation_step) if w.escalation_step else ''})" for w, i in late[:10]]
            if len(late) > 10:
                lines.append(f"  … and {len(late) - 10} more")
            lines.append("")
        report["digests"].append({"to": u.full_name, "email": u.email, "projects": len(blocks), "delayed": total})
        if not dry_run:
            notify(db, u, "digest", f"Weekly delay digest: {total} delayed task(s) in {len(blocks)} project(s)", "\n".join(lines), f"/projects/{blocks[0][0].id}", blocks[0][0].id)
    return report


def escalated_tasks(db: Session, project_id: uuid.UUID) -> list[dict]:
    """Tasks currently escalated on a project, with their moves, for the dashboard."""
    out = []
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.escalation_step > 0)):
        moves = list(db.scalars(select(TaskEscalation).where(TaskEscalation.work_item_id == w.id).order_by(TaskEscalation.at)))
        last = moves[-1] if moves else None
        out.append({"id": str(w.id), "title": w.title, "step": w.escalation_step, "since": w.escalated_at.isoformat() if w.escalated_at else None, "owner": w.owner_name,
                    "level": last.level_name if last else None, "days_late": last.days_late if last else None,
                    "moves": [{"step": m.step, "from": names.get(m.from_user_id), "to": names.get(m.to_user_id), "level": m.level_name, "at": m.at.isoformat()} for m in moves]})
    out.sort(key=lambda x: (-x["step"], x["title"]))
    return out



# ------------------------------------------------------------------------------------------------ weekly mail for everyone with work
def send_weekly_team_mail(db: Session, today: date, dry_run: bool = False) -> dict:
    """Every person with work gets one Monday mail per run: what they finished in the last 7 days, what is overdue, and what is due in the next 7."""
    from datetime import timedelta

    report: dict = {"as_of": today.isoformat(), "dry_run": dry_run, "mails": []}
    projects, _ = _projects(db, None)
    mine: dict[uuid.UUID, dict[str, list]] = {}
    for p in projects:
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task", WorkItem.deleted_at.is_(None))):
            who = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible")))
            if w.responsible_user_id:
                who.add(w.responsible_user_id)
            if not who:
                continue
            start, fin = w.revised_start or w.planned_start, w.revised_finish or w.planned_finish
            closed = w.status_category in ("done", "cancelled") or w.actual_finish is not None
            if closed:
                done_on = w.actual_finish or (w.updated_at.date() if w.updated_at else None)
                bucket = "done" if (w.status_category == "done" and done_on and today - timedelta(days=7) <= done_on <= today) else None
            elif fin and fin < today:
                bucket = "overdue"
            elif fin and today <= fin <= today + timedelta(days=7):
                bucket = "next"
            else:
                bucket = None
            if bucket:
                for uid in who:
                    mine.setdefault(uid, {"done": [], "overdue": [], "next": []})[bucket].append((p, w, fin))
    for uid, b in mine.items():
        u = db.get(User, uid)
        if u is None or u.status != "ACTIVE":
            continue
        lines = [f"Your week, {today.isoformat()}", ""]
        for key, head in (("overdue", "Overdue"), ("next", "Due in the next 7 days"), ("done", "Done in the last 7 days")):
            if b[key]:
                lines.append(f"{head} ({len(b[key])})")
                lines += [f"  - {p.code} · {w.title}" + (f" (due {fin.isoformat()})" if fin and key != "done" else "") for p, w, fin in sorted(b[key], key=lambda x: x[2] or today)[:15]]
                lines.append("")
        report["mails"].append({"to": u.full_name, "email": u.email, "overdue": len(b["overdue"]), "next": len(b["next"]), "done": len(b["done"])})
        if not dry_run:
            notify(db, u, "weekly", f"Your week: {len(b['overdue'])} overdue, {len(b['next'])} due soon, {len(b['done'])} done", "\n".join(lines), "/my-tasks", None)
    return report


# ------------------------------------------------------------------------------------------------ weekly: what was completed
def send_weekly_completed(db: Session, today: date, dry_run: bool = False) -> dict:
    """Once a week, tell the level above the people who did the work, and the notification users of each task, how many tasks and detail lines were completed in the last 7 days.
    Nobody is told about their own completions. One notice per person, with a block per project."""
    from datetime import timedelta

    from app.models import TaskDetailRow, TaskDetailSheet

    report: dict = {"as_of": today.isoformat(), "dry_run": dry_run, "notices": [], "completed": {"tasks": 0, "lines": 0}}
    since = today - timedelta(days=7)
    projects, _ = _projects(db, None)
    per_user: dict[uuid.UUID, dict[uuid.UUID, dict]] = {}
    names: dict[uuid.UUID, str] = {}

    def name(uid: uuid.UUID) -> str:
        if uid not in names:
            u = db.get(User, uid)
            names[uid] = u.full_name if u else "someone"
        return names[uid]

    for p in projects:
        team = team_users(db, p)
        lm = level_map(db, p, team)
        levels = _levels(db, p, lm) if lm else []
        done: list[tuple[str, str, set[uuid.UUID], set[uuid.UUID]]] = []  # (kind, title, who did it, who follows it)
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task", WorkItem.deleted_at.is_(None))):
            on = w.actual_finish or (w.updated_at.date() if w.updated_at else None)
            if w.status_category != "done" or on is None or not (since <= on <= today):
                continue
            who = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible")))
            if w.responsible_user_id:
                who.add(w.responsible_user_id)
            follow = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "notification")))
            if w.notification_user_id:
                follow.add(w.notification_user_id)
            done.append(("task", w.title, who, follow))
        for s, w in db.execute(select(TaskDetailSheet, WorkItem).join(WorkItem, WorkItem.id == TaskDetailSheet.work_item_id).where(WorkItem.project_id == p.id, WorkItem.deleted_at.is_(None))).all():
            pcols = [c["key"] for c in (s.columns or []) if c.get("type") == "person"]
            label = next((c["key"] for c in (s.columns or []) if c.get("type") in ("text", "longtext")), None)
            follow = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "notification")))
            for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == s.id)):
                d = r.data or {}
                if not d.get("_done") or not d.get("_done_on") or not (since.isoformat() <= str(d["_done_on"])[:10] <= today.isoformat()):
                    continue
                who = set()
                for k in pcols:
                    try:
                        who.add(uuid.UUID(str(d.get(k) or "")))
                    except ValueError:
                        pass
                done.append(("line", f"{w.title} › {d.get(label) or 'a line'}" if label else w.title, who, follow))
        for kind, title, who, follow in done:
            report["completed"]["tasks" if kind == "task" else "lines"] += 1
            to = set(follow)
            for h in who:
                up = _next_up(db, p, h, lm, levels)
                if up:
                    to |= set(up[1])
            for uid in to - who:
                blk = per_user.setdefault(uid, {}).setdefault(p.id, {"project": p, "tasks": [], "lines": []})
                blk["tasks" if kind == "task" else "lines"].append((title, ", ".join(sorted(name(x) for x in who)) or "someone"))
    for uid, blocks in per_user.items():
        u = db.get(User, uid)
        if u is None or u.status != "ACTIVE":
            continue
        n_t = sum(len(b["tasks"]) for b in blocks.values())
        n_l = sum(len(b["lines"]) for b in blocks.values())
        lines = [f"Completed in the last 7 days, to {today.isoformat()}", ""]
        for b in blocks.values():
            p = b["project"]
            lines.append(f"{p.code} · {p.name}: {len(b['tasks'])} task(s) and {len(b['lines'])} detail line(s) completed")
            lines += [f"  - {t} (by {who})" for t, who in (b["tasks"] + b["lines"])[:12]]
            if len(b["tasks"]) + len(b["lines"]) > 12:
                lines.append(f"  … and {len(b['tasks']) + len(b['lines']) - 12} more")
            lines.append("")
        report["notices"].append({"to": u.full_name, "email": u.email, "tasks": n_t, "lines": n_l, "projects": len(blocks)})
        if not dry_run:
            first = next(iter(blocks.values()))["project"]
            notify(db, u, "weekly", f"{n_t} task(s) and {n_l} detail line(s) completed this week", "\n".join(lines), f"/projects/{first.id}", first.id)
    return report


# ------------------------------------------------------------------------------------------------ late-task notices (the waits are set per project)


def send_delay_notices(db: Session, today: date, dry_run: bool = False) -> dict:
    """A late task tells its owner and the project manager once it is late by the project's notice_pm_after (3 working days unless changed), and top
    management once late by notice_top_after (5 unless changed). Each notice is sent once per task: kind delay3 is the first, delay5 the second."""
    from app.core.automation import WAITS, wait_over
    report: dict = {"as_of": today.isoformat(), "dry_run": dry_run, "sent": []}
    projects, _ = _projects(db, None)
    for p in projects:
        team = team_users(db, p)
        lm = level_map(db, p, team)
        levels = _levels(db, p, lm) if lm else []
        top = next((lv.user_ids for lv in levels if lv.user_ids), []) or ([p.manager_id] if p.manager_id else [])
        cal = project_workcal(db, p)
        for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.kind == "task", WorkItem.deleted_at.is_(None))):
            if w.status_category in ("done", "cancelled") or w.actual_finish is not None:
                continue
            fin = w.revised_finish or w.planned_finish
            if fin is None or fin >= today:
                continue
            late = wd.working_days_between(fin, today, cal)
            for kind, token, who in (("delay3", p.notice_pm_after or "3", "pm"), ("delay5", p.notice_top_after or "5", "top")):
                if token == "0" or not wait_over(fin, today, token, cal):  # "straight away" is not offered here: a task is late from the day after its due date
                    continue
                if db.scalar(select(Notification.id).where(Notification.work_item_id == w.id, Notification.kind == kind)) is not None:
                    continue
                if who == "top":
                    to = set(top)
                else:
                    to = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible")))
                    to |= {x for x in (w.responsible_user_id, p.manager_id) if x}
                for uid in to:
                    u = db.get(User, uid)
                    if u is None or u.status != "ACTIVE":
                        continue
                    report["sent"].append({"task": w.title, "project": p.code, "days": late, "after": WAITS.get(token, token), "to": u.full_name})
                    if not dry_run:
                        notify(db, u, kind, f"{late} working day{'s' if late != 1 else ''} late: {w.title}", f"{p.code} · {w.title} was due {fin.isoformat()} and is now {late} working day(s) late.", f"/projects/{p.id}?tab=Plan&task={w.id}", p.id, w.id)
    return report
