"""Automation rules of a project: list, add, change, switch off, delete."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import row_to_dict, write_audit
from app.core.automation import ACTIONS, TRIGGERS, WAITS
from app.core.deps import accessible_project_ids, get_db, require
from app.models import AutomationRule, User

router = APIRouter()  # /projects/{project_id}/rules
CATEGORIES = {"not_started", "in_progress", "done", "blocked", "cancelled"}


class RuleIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    trigger: str
    condition: dict = Field(default_factory=dict)
    action: str
    params: dict = Field(default_factory=dict)
    enabled: bool = True


class RulePatch(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=200)
    condition: Optional[dict] = None
    params: Optional[dict] = None
    enabled: Optional[bool] = None


def _bad(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


def _clean(db: Session, project_id: uuid.UUID, trigger: str, action: str, condition: dict, params: dict, project=None, actor=None) -> tuple[dict, dict]:
    cond = {}
    if trigger == "status_changed" and condition.get("to_category"):
        if condition["to_category"] not in CATEGORIES:
            raise _bad("to_category must be one of " + ", ".join(sorted(CATEGORIES)))
        cond["to_category"] = condition["to_category"]
    if trigger == "finish_moved_later":
        n = condition.get("min_days", 1)
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= 365:
            raise _bad("min_days must be a whole number from 1 to 365")
        cond["min_days"] = n
    for k in ("phase_id", "product_id"):
        if condition.get(k):
            try:
                cond[k] = str(uuid.UUID(str(condition[k])))
            except ValueError as e:
                raise _bad(f"{k} is not valid") from e
    out: dict = {}
    if action == "notify":
        ids = params.get("user_ids") or []
        if not isinstance(ids, list) or not ids or len(ids) > 30:
            raise _bad("Choose who to tell (1 to 30 people)")
        good = []
        for raw in dict.fromkeys(str(i) for i in ids):
            try:
                uid = uuid.UUID(raw)
            except ValueError as e:
                raise _bad("A person is not valid") from e
            u = db.get(User, uid)
            if u is None:
                raise _bad("One of the people you chose no longer exists. Remove them and choose again.")
            if u.status != "ACTIVE":
                raise _bad(f"{u.full_name} is not an active user, so cannot be told. Remove them or choose someone else.")
            allowed = accessible_project_ids(db, u)
            if allowed is not None and project_id not in allowed:
                from app.api.hierarchy import grant_access, team_users

                if project is not None and u.id in {x.id for x in team_users(db, project)}:
                    grant_access(db, project, [u.id], actor, "so an automation rule can tell them")  # on the project's team: give them access instead of refusing
                else:
                    raise _bad(f"{u.full_name} is not on this project and cannot open it, so cannot be told. Add them to the project's team first.")
            good.append(str(uid))
        out["user_ids"] = good
        out["message"] = str(params.get("message") or "")[:500]
    elif action == "flag_risk":
        out["title"] = str(params.get("title") or "Needs attention")[:200]
    for k in ("pm_after", "top_after"):  # tell the project manager / top management after this wait, while it still holds
        v = str(params.get(k) or "off")
        if v not in WAITS:
            raise _bad(f"{k} must be one of " + ", ".join(WAITS))
        out[k] = v
    return cond, out


def _out(r: AutomationRule) -> dict:
    return {"id": str(r.id), "name": r.name, "trigger": r.trigger, "condition": r.condition or {}, "action": r.action, "params": r.params or {}, "enabled": bool(r.enabled),
            "run_count": r.run_count or 0, "last_run_at": r.last_run_at.isoformat() if r.last_run_at else None}


@router.get("/{project_id}/rules")
def list_rules(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    rows = db.scalars(select(AutomationRule).where(AutomationRule.project_id == project_id).order_by(AutomationRule.created_at)).all()
    return {"items": [_out(r) for r in rows], "triggers": list(TRIGGERS), "actions": list(ACTIONS)}


@router.post("/{project_id}/rules", status_code=status.HTTP_201_CREATED)
def add_rule(project_id: uuid.UUID, body: RuleIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    if body.trigger not in TRIGGERS or body.action not in ACTIONS:
        raise _bad("Unknown trigger or action")
    cond, params = _clean(db, project_id, body.trigger, body.action, body.condition, body.params, project, user)
    r = AutomationRule(project_id=project_id, name=body.name.strip(), trigger=body.trigger, condition=cond, action=body.action, params=params, enabled=1 if body.enabled else 0, created_by=user.id)
    db.add(r)
    db.flush()
    write_audit(db, user, "create", "automation_rule", r.id, after=row_to_dict(r))
    db.commit()
    return _out(r)


@router.patch("/{project_id}/rules/{rid}")
def change_rule(project_id: uuid.UUID, rid: uuid.UUID, body: RulePatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    r = db.get(AutomationRule, rid)
    if r is None or r.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Rule not found")
    before = row_to_dict(r)
    if body.name is not None:
        r.name = body.name.strip()
    if body.enabled is not None:
        r.enabled = 1 if body.enabled else 0
    if body.condition is not None or body.params is not None:
        r.condition, r.params = _clean(db, project_id, r.trigger, r.action, body.condition if body.condition is not None else (r.condition or {}), body.params if body.params is not None else (r.params or {}), project, user)
    write_audit(db, user, "update", "automation_rule", r.id, before=before, after=row_to_dict(r))
    db.commit()
    return _out(r)


@router.delete("/{project_id}/rules/{rid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_rule(project_id: uuid.UUID, rid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    r = db.get(AutomationRule, rid)
    if r is None or r.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Rule not found")
    write_audit(db, user, "delete", "automation_rule", r.id, before=row_to_dict(r))
    db.delete(r)
    db.commit()
