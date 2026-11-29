"""Runs a project's automation rules when a task changes. A rule can never break the change that triggered it."""
import logging
import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AutomationRule, Project, RegisterItem, User
from app.models.canonical import WorkItem

log = logging.getLogger("wfx.rules")
TRIGGERS = ("status_changed", "finish_moved_later", "task_created")
ACTIONS = ("notify", "flag_risk")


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
            ran += 1
        except Exception:  # noqa: BLE001 (a rule must never undo or block the edit that triggered it)
            log.exception("automation rule %s failed", rule.id)
    return ran
