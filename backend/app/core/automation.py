"""Runs a project's automation rules when a task changes. A rule can never break the change that triggered it."""
import calendar
import logging
import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AutomationRule, Project, RegisterItem, RuleFollowup, User
from app.models.canonical import WorkItem

log = logging.getLogger("wfx.rules")
TRIGGERS = ("status_changed", "finish_moved_later", "task_created")
ACTIONS = ("notify", "flag_risk")
# how long to wait: "0" straight away, "1".."6" working days, a calendar week, two weeks or month, or never
WAITS = {"0": "straight away", "1": "1 day", "2": "2 days", "3": "3 days", "4": "4 days", "5": "5 days", "6": "6 days", "1w": "1 week", "2w": "2 weeks", "1m": "1 month", "off": "never"}


def _add_month(d: date) -> date:
    y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
    return d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))


def wait_over(start: date, today: date, token: str | None, cal) -> bool:
    """Has the wait `token` passed since `start`? Days are working days of the project calendar; a week and a month are calendar time."""
    from app.core import workdays as wd

    token = token or "off"
    if token == "off" or token not in WAITS:
        return False
    if token == "0":
        return today >= start
    if token in ("1w", "2w"):
        return today >= start + timedelta(days=7 if token == "1w" else 14)
    if token == "1m":
        return today >= _add_month(start)
    return wd.working_days_between(start, today, cal) >= int(token)


def top_people(db: Session, project: Project) -> list[uuid.UUID]:
    """Top management of a project: the top level of its hierarchy team that has people, else the project manager."""
    from app.api.hierarchy import level_map, team_users
    from app.core.escalation import _levels

    lm = level_map(db, project, team_users(db, project))
    levels = _levels(db, project, lm) if lm else []
    return next((lv.user_ids for lv in levels if lv.user_ids), []) or ([project.manager_id] if project.manager_id else [])


def _effective_finish(d: dict):
    return d.get("revised_finish") or d.get("planned_finish")


def _matches(rule: AutomationRule, trigger: str, w: WorkItem, before: dict | None) -> dict | None:
    """The facts of the event if this rule should fire, else None."""
    if rule.trigger != trigger:
        return None
    c = rule.condition or {}
    if c.get("phase_id") and str(w.phase_id) != str(c["phase_id"]):
        return None
    if c.get("product_id") and str(w.product_id) != str(c["product_id"]):
        return None
    if trigger == "status_changed":
        if before is None or before.get("status_raw") == w.status_raw:
            return None
        if c.get("to_category") and w.status_category != c["to_category"]:
            return None
        return {"from": before.get("status_raw") or "no status", "to": w.status_raw or "no status"}
    if trigger == "finish_moved_later":
        if before is None:
            return None
        old, new = _effective_finish(before), w.revised_finish or w.planned_finish
        old = old if isinstance(old, str) else (old.isoformat() if old else None)
        if not old or not new:
            return None
        days = (new - datetime.fromisoformat(old).date()).days
        return {"days": days, "old": old, "new": new.isoformat()} if days >= int(c.get("min_days") or 1) else None
    if trigger == "task_created":
        return {}
    return None


def run_rules(db: Session, project: Project, w: WorkItem, before: dict | None, actor: User | None, trigger: str) -> int:
    """Fires every enabled rule of the project that matches. Returns how many ran. Errors are logged and swallowed."""
    from app.core.escalation import notify

    ran = 0
    rules = db.scalars(select(AutomationRule).where(AutomationRule.project_id == project.id, AutomationRule.enabled == 1, AutomationRule.trigger == trigger)).all()
    for rule in rules:
        try:
            facts = _matches(rule, trigger, w, before)
            if facts is None:
                continue
            link = f"/projects/{project.id}?tab=Plan&task={w.id}"
            what = {"status_changed": f"changed from {facts.get('from')} to {facts.get('to')}", "finish_moved_later": f"finish date moved {facts.get('days')} day(s) later", "task_created": "was added"}[trigger]
            with db.begin_nested():
                if rule.action == "notify":
                    msg = ((rule.params or {}).get("message") or "").strip()
                    for uid in dict.fromkeys((rule.params or {}).get("user_ids") or []):
                        u = db.get(User, uuid.UUID(str(uid)))
                        if u is not None and u.status == "ACTIVE" and (actor is None or u.id != actor.id):
                            notify(db, u, "rule", f"{rule.name}: {w.title}", f"{w.title} {what}." + (f"\n{msg}" if msg else ""), link, project.id, w.id)
                elif rule.action == "flag_risk":
                    title = f"{(rule.params or {}).get('title') or 'Needs attention'}: {w.title}"[:300]
                    if not db.scalar(select(RegisterItem.id).where(RegisterItem.project_id == project.id, RegisterItem.work_item_id == w.id, RegisterItem.title == title, RegisterItem.status.in_(("open", "mitigating")))):
                        db.add(RegisterItem(project_id=project.id, kind="risk", title=title, description=f"Raised by the rule \u201c{rule.name}\u201d: the task {what}.", status="open", impact="medium", likelihood="high",
                                            owner_user_id=w.responsible_user_id, work_item_id=w.id, created_by=actor.id if actor else None))
                rule.run_count = (rule.run_count or 0) + 1
                rule.last_run_at = datetime.now(timezone.utc)
                _start_followup(db, project, rule, w, what, actor)
            ran += 1
        except Exception:  # noqa: BLE001 (a rule must never undo or block the edit that triggered it)
            log.exception("automation rule %s failed", rule.id)
    return ran


def _waits(rule: AutomationRule) -> tuple[str, str]:
    p = rule.params or {}
    return str(p.get("pm_after") or "off"), str(p.get("top_after") or "off")


def _start_followup(db: Session, project: Project, rule: AutomationRule, w: WorkItem, what: str, actor: User | None) -> None:
    """Remember that the rule fired, so the project manager and top management can be told after the rule's waits. "Straight away" is sent now."""
    pm, top = _waits(rule)
    if pm == "off" and top == "off":
        return
    open_one = db.scalar(select(RuleFollowup).where(RuleFollowup.rule_id == rule.id, RuleFollowup.work_item_id == w.id, RuleFollowup.closed_at.is_(None)))
    if open_one is not None:  # fired again while the first is still running: start the clock again
        open_one.closed_at = datetime.now(timezone.utc)
    fu = RuleFollowup(rule_id=rule.id, project_id=project.id, work_item_id=w.id, fired_on=date.today(), what=what[:300], state=(w.status_raw or "")[:100] or None)
    db.add(fu)
    db.flush()
    for stage, token in (("pm", pm), ("top", top)):
        if token == "0":
            _tell(db, project, rule, w, fu, stage, actor)
    _maybe_close(fu, rule)


def _tell(db: Session, project: Project, rule: AutomationRule, w: WorkItem, fu: RuleFollowup, stage: str, actor: User | None = None) -> int:
    from app.core.escalation import notify

    ids = [project.manager_id] if stage == "pm" and project.manager_id else (top_people(db, project) if stage == "top" else [])
    who = "the project manager" if stage == "pm" else "top management"
    since = "today" if fu.fired_on >= date.today() else f"on {fu.fired_on.strftime('%d %b %Y')}"
    still = "" if fu.fired_on >= date.today() else " It is still the case."
    n = 0
    for uid in dict.fromkeys(ids):
        u = db.get(User, uid)
        if u is None or u.status != "ACTIVE" or (actor is not None and u.id == actor.id):
            continue
        notify(db, u, "rule", f"{rule.name}: {w.title}", f"{project.code} · {w.title} {fu.what} {since}.{still}\nSent to {who} by the rule \u201c{rule.name}\u201d.",
               f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)
        n += 1
    setattr(fu, f"{stage}_sent_at", datetime.now(timezone.utc))
    return n


def _maybe_close(fu: RuleFollowup, rule: AutomationRule) -> None:
    pm, top = _waits(rule)
    if (pm == "off" or fu.pm_sent_at) and (top == "off" or fu.top_sent_at):
        fu.closed_at = fu.closed_at or datetime.now(timezone.utc)


def _still_holds(rule: AutomationRule, w: WorkItem | None, fu: RuleFollowup) -> bool:
    if w is None or w.deleted_at is not None:
        return False
    if rule.trigger == "status_changed":
        to = (rule.condition or {}).get("to_category")
        return w.status_category == to if to else (w.status_raw or None) == fu.state
    return w.status_category not in ("done", "cancelled") and w.actual_finish is None


def run_rule_followups(db: Session, today: date, dry_run: bool = False) -> dict:
    """Once a day: tell the project manager and top management about rules that fired and still hold once the rule's wait has passed."""
    from app.api.calendars import project_workcal

    report: dict = {"as_of": today.isoformat(), "sent": [], "closed": 0}
    cals: dict = {}
    for fu in db.scalars(select(RuleFollowup).where(RuleFollowup.closed_at.is_(None))).all():
        rule, p, w = db.get(AutomationRule, fu.rule_id), db.get(Project, fu.project_id), db.get(WorkItem, fu.work_item_id)
        if rule is None or p is None or not rule.enabled or not _still_holds(rule, w, fu):
            if not dry_run:
                fu.closed_at = datetime.now(timezone.utc)
            report["closed"] += 1
            continue
        cal = cals.get(p.id) or cals.setdefault(p.id, project_workcal(db, p))
        pm, top = _waits(rule)
        for stage, token in (("pm", pm), ("top", top)):
            if getattr(fu, f"{stage}_sent_at") is None and wait_over(fu.fired_on, today, token, cal):
                report["sent"].append({"rule": rule.name, "task": w.title, "project": p.code, "to": stage})
                if not dry_run:
                    _tell(db, p, rule, w, fu, stage)
        if not dry_run:
            _maybe_close(fu, rule)
    return report
