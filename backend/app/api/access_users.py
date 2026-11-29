"""Per-person access: rules on top of a permission set (template), bulk apply with optimistic concurrency, compare, Admin-only preview.

Everything here is computed by app.core.access / app.core.fields, the same code the real request guards use.
Only an Admin, or someone who holds users.manage, may use these endpoints; the preview is Admin-only. Nobody can hand out more than they hold.
"""
from __future__ import annotations

import uuid
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import access as eng
from app.core import fields as fld
from app.core import sessions
from app.core.audit import write_audit
from app.core.deps import accessible_project_ids, current_user, get_db, project_access_level, require
from app.core.permissions import ACTIONS, CATALOGUE, MODULES
from app.models import (
    AccessRule, Customer, DependencyItem, Project, Role, User, UserCustomerAccess, UserProjectAccess, WorkItem,
)

router = APIRouter()
DANGEROUS_ACTIONS = ("delete", "manage", "configure", "export")


def manager(user: User = Depends(require("users.manage"))) -> User:
    return user


def admin_only(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can use Access Preview")
    return user


# ---------------------------------------------------------------------------------------------------------- schemas
class RuleIn(BaseModel):
    scope_type: Literal["global", "customer", "project"] = "global"
    scope_id: Optional[uuid.UUID] = None
    kind: Literal["module", "action", "field", "record", "approval", "assign"]
    key: str = Field(min_length=1, max_length=120)
    effect: Literal["allow", "deny"] = "allow"
    value: str = Field("", max_length=20)
    reason: Optional[str] = Field(None, max_length=300)


class Op(BaseModel):
    op: Literal["set", "clear", "grant_project", "grant_customer"]
    rule: Optional[RuleIn] = None
    project_id: Optional[uuid.UUID] = None
    customer_id: Optional[uuid.UUID] = None
    level: Optional[Literal["full", "view"]] = None  # grants: None removes the grant


class ApplyIn(BaseModel):
    expected_version: int
    changes: list[Op] = Field(max_length=500)
    reason: Optional[str] = Field(None, max_length=300)
    confirm_dangerous: bool = False
    dry_run: bool = False


class TemplateIn(BaseModel):
    template_id: uuid.UUID
    expected_version: int
    keep_rules: bool = True
    confirm_dangerous: bool = False
    dry_run: bool = False
    reason: Optional[str] = Field(None, max_length=300)


class CopyIn(BaseModel):
    source_user_id: uuid.UUID
    expected_version: int
    confirm_dangerous: bool = False
    dry_run: bool = False
    reason: Optional[str] = Field(None, max_length=300)


class RevokeAllIn(BaseModel):
    expected_version: int
    confirm_email: str
    end_sessions: bool = False
    reason: Optional[str] = Field(None, max_length=300)


class PreviewIn(BaseModel):
    user_id: uuid.UUID
    pending: list[Op] = []
    project_id: Optional[uuid.UUID] = None


# --------------------------------------------------------------------------------------------------------- helpers
def _identity(r) -> tuple:
    return (r.scope_type, str(r.scope_id) if r.scope_id else None, r.kind, r.key, r.value if r.kind == "record" else "")


def _validate(db: Session, target: User, r: RuleIn) -> RuleIn:
    if target.is_admin:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Admin accounts always hold every permission; rules do not apply to them")
    if r.scope_type == "global":
        r.scope_id = None
    elif r.scope_id is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer or project rule needs the customer or project")
    elif r.scope_type == "customer":
        if db.get(Customer, r.scope_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown customer")
    else:
        p = db.get(Project, r.scope_id)
        if p is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown project")
    if target.account_type == "customer":
        if r.effect == "allow" and r.scope_type == "global":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user cannot be given global access")
        if r.scope_type == "customer" and r.scope_id != target.customer_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user stays inside their own customer")
        if r.scope_type == "project" and db.get(Project, r.scope_id).customer_id != target.customer_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user stays inside their own customer")
    bad = HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Invalid {r.kind} rule: {r.key}")
    if r.kind == "module":
        if r.key not in MODULES:
            raise bad
    elif r.kind in ("action", "approval", "assign"):
        if r.key not in CATALOGUE:
            raise bad
        if r.kind == "approval" and not r.key.endswith(".approve") or r.kind == "assign" and not r.key.endswith(".assign"):
            raise bad
    elif r.kind == "field":
        ent, _, f = r.key.partition(".")
        if ent not in fld._FIELDS or f not in {k for k, _, _ in fld._FIELDS[ent]}:
            raise bad
        if r.effect == "deny":
            r.value = "hidden"
        elif r.value not in fld.FIELD_MODES:
            raise bad
    elif r.kind == "record":
        ent, _, rid = r.key.partition(":")
        model = {"work_item": WorkItem, "pending_item": DependencyItem}.get(ent)
        try:
            ok = model is not None and db.get(model, uuid.UUID(rid)) is not None
        except ValueError:
            ok = False
        if not ok or r.value not in eng.RECORD_ACTIONS:
            raise bad
    return r


def _scope_label(db: Session, r: AccessRule) -> str:
    if r.scope_type == "global":
        return "Everywhere"
    if r.scope_type == "customer":
        c = db.get(Customer, r.scope_id)
        return f"Customer: {c.name}" if c else "Customer (removed)"
    p = db.get(Project, r.scope_id)
    return f"Project: {p.name}" if p else "Project (removed)"


def _record_label(db: Session, key: str) -> str | None:
    ent, _, rid = key.partition(":")
    model, col = {"work_item": (WorkItem, "title"), "pending_item": (DependencyItem, "description")}.get(ent, (None, None))
    try:
        row = db.get(model, uuid.UUID(rid)) if model else None
    except ValueError:
        row = None
    return (getattr(row, col) or "")[:120] if row else None


def _rule_out(db: Session, r: AccessRule) -> dict:
    return {"label": _record_label(db, r.key) if r.kind == "record" else None, "id": str(r.id), "scope_type": r.scope_type, "scope_id": str(r.scope_id) if r.scope_id else None, "scope_label": _scope_label(db, r),
            "kind": r.kind, "key": r.key, "effect": r.effect, "value": r.value, "reason": r.reason,
            "created_at": r.created_at.isoformat() if r.created_at else None}


def _grants(db: Session, u: User) -> dict:
    projects = db.execute(select(UserProjectAccess.project_id, UserProjectAccess.access_level, Project.name).join(Project, Project.id == UserProjectAccess.project_id)
                          .where(UserProjectAccess.user_id == u.id)).all()
    customers = db.execute(select(UserCustomerAccess.customer_id, UserCustomerAccess.access_level, Customer.name).join(Customer, Customer.id == UserCustomerAccess.customer_id)
                           .where(UserCustomerAccess.user_id == u.id)).all()
    return {"projects": [{"id": str(i), "level": lv, "name": n} for i, lv, n in projects],
            "customers": [{"id": str(i), "level": lv, "name": n} for i, lv, n in customers]}


def _summary(db: Session, u: User, grants: dict, eff: dict) -> list[str]:
    out = []
    kind = {"admin": "an Admin", "internal": "an internal user", "customer": "a customer user", "partner": "a partner user"}[u.account_type]
    out.append(f"{u.full_name} is {kind}" + (f" ({u.designation})" if u.designation else "") + f", using the permission set {u.role.name}.")
    if u.is_admin:
        return out + ["Admins hold every permission on every project. Rules do not apply to them."]
    if u.account_type == "customer":
        out.append("Can only see projects of their own customer." if u.is_customer_admin else "Can only see projects of their own customer that were shared with them.")
    elif u.is_global:
        out.append("Sees every project (the permission set is global).")
    else:
        n_p, n_c = len(grants["projects"]), len(grants["customers"])
        out.append("Sees " + (f"{n_c} customer(s) and {n_p} project(s) they were given." if n_p + n_c else "no projects yet (none were given)."))
    mods = [MODULES[m][0] for m, a in eff["modules"].items() if a]
    out.append("Modules on: " + (", ".join(mods) if mods else "none") + ".")
    rules = u.access_rules
    if rules:
        deny = sum(r.effect == "deny" for r in rules)
        out.append(f"{len(rules)} personal exception(s): {len(rules) - deny} allow, {deny} deny.")
    else:
        out.append("No personal exceptions: the permission set decides everything.")
    view_only = [g["name"] for g in grants["projects"] + grants["customers"] if g["level"] == "view"]
    if view_only:
        out.append("View-only on: " + ", ".join(view_only[:5]) + ("..." if len(view_only) > 5 else "") + ".")
    return out


def _detail(db: Session, u: User) -> dict:
    grants = _grants(db, u)
    eff = eng.effective_map(u) if not u.is_admin else {"cells": sorted(CATALOGUE), "modules": {m: list(a) for m, (_, a) in MODULES.items()}}
    return {
        "user": {"id": str(u.id), "full_name": u.full_name, "email": u.email, "account_type": u.account_type, "designation": u.designation, "status": u.status,
                 "customer_id": str(u.customer_id) if u.customer_id else None, "is_customer_admin": u.is_customer_admin, "is_global": u.is_global},
        "version": u.access_version,
        "template": {"id": str(u.role.id), "name": u.role.name, "is_global_scope": u.role.is_global_scope, "cells": sorted(eng.template_cells(u))},
        "rules": [_rule_out(db, r) for r in u.access_rules],
        "grants": grants, "effective": eff, "summary": _summary(db, u, grants, eff),
        "fields": {e: fld.field_modes(u, e) for e in fld.ENTITIES}, "editable": not u.is_admin,
    }


def _target(db: Session, uid: uuid.UUID, actor: User) -> User:
    u = db.get(User, uid)
    if u is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if u.is_admin and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can change an Admin account")
    return u


def _check_version(u: User, expected: int) -> None:
    if u.access_version != expected:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "version_conflict", "message": "Someone else changed this person's access while you were editing.",
                                                       "current_version": u.access_version})


def _snapshot(db: Session, u: User) -> dict:
    return {"template": str(u.role_id), "rules": [{k: v for k, v in _rule_out(db, r).items() if k not in ("id", "scope_label", "created_at", "label")} for r in u.access_rules],
            "grants": _grants(db, u)}


def _apply_ops(db: Session, actor: User, u: User, ops: list[Op], rules: list[AccessRule]) -> list[AccessRule]:
    """Returns the new rule list (rows already added/removed in the session). Grants are written directly."""
    cur = {_identity(r): r for r in rules}
    mine = actor.permission_codes
    for op in ops:
        if op.op in ("set", "clear"):
            if op.rule is None:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A rule change needs the rule")
            r = _validate(db, u, op.rule)
            ident = (r.scope_type, str(r.scope_id) if r.scope_id else None, r.kind, r.key, r.value if r.kind == "record" else "")
            old = cur.pop(ident, None)
            if old is not None:
                db.delete(old)
            if op.op == "set":
                if r.effect == "allow" and r.kind in ("module", "action", "approval", "assign") and not actor.is_admin:
                    cells = {f"{r.key}.view"} if r.kind == "module" else {r.key}
                    if not cells <= mine:
                        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You cannot grant a permission you do not hold: {sorted(cells)[0]}")
                new = AccessRule(user_id=u.id, scope_type=r.scope_type, scope_id=r.scope_id, kind=r.kind, key=r.key, effect=r.effect, value=r.value,
                                 reason=r.reason, created_by=actor.id)
                db.add(new)
                cur[ident] = new
        else:
            _grant(db, u, op)
    return list(cur.values())


def _grant(db: Session, u: User, op: Op) -> None:
    if u.account_type == "customer":
        if op.op == "grant_customer" and op.customer_id != u.customer_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user stays inside their own customer")
        if op.op == "grant_project":
            p = db.get(Project, op.project_id) if op.project_id else None
            if p is None or p.customer_id != u.customer_id:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user stays inside their own customer")
    if op.op == "grant_project":
        if op.project_id is None or db.get(Project, op.project_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown project")
        row = db.get(UserProjectAccess, (u.id, op.project_id))
        if op.level is None:
            if row:
                db.delete(row)
        elif row:
            row.access_level = op.level
        else:
            db.add(UserProjectAccess(user_id=u.id, project_id=op.project_id, access_level=op.level))
    else:
        if op.customer_id is None or db.get(Customer, op.customer_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown customer")
        row = db.get(UserCustomerAccess, (u.id, op.customer_id))
        if op.level is None:
            if row:
                db.delete(row)
        elif row:
            row.access_level = op.level
        else:
            db.add(UserCustomerAccess(user_id=u.id, customer_id=op.customer_id, access_level=op.level))


def _transient(rules: list[AccessRule]) -> list[AccessRule]:
    return [AccessRule(scope_type=r.scope_type, scope_id=r.scope_id, kind=r.kind, key=r.key, effect=r.effect, value=r.value) for r in rules]


def _simulate(db: Session, u: User, ops: list[Op]) -> list[AccessRule]:
    """The rule list after `ops`, built in memory only (nothing is added to the session)."""
    cur = {_identity(r): r for r in u.access_rules}
    for op in ops:
        if op.op in ("set", "clear") and op.rule is not None:
            r = _validate(db, u, op.rule.model_copy())
            ident = (r.scope_type, str(r.scope_id) if r.scope_id else None, r.kind, r.key, r.value if r.kind == "record" else "")
            cur.pop(ident, None)
            if op.op == "set":
                cur[ident] = AccessRule(scope_type=r.scope_type, scope_id=r.scope_id, kind=r.kind, key=r.key, effect=r.effect, value=r.value, reason=r.reason)
    return list(cur.values())


def _delta(u: User, before: set[str], after: set[str]) -> dict:
    return {"gained": sorted(after - before), "lost": sorted(before - after)}


def _warnings(db: Session, u: User, ops: list[Op], before_cells: set[str], after_cells: set[str], new_template: Role | None = None) -> list[dict]:
    w: list[dict] = []
    for op in ops:
        r = op.rule
        if op.op == "set" and r is not None and r.effect == "allow" and r.scope_type == "global":
            if r.kind == "module" or (r.kind in ("action", "approval", "assign") and r.key.split(".")[-1] in DANGEROUS_ACTIONS):
                label = MODULES[r.key][0] if r.kind == "module" else CATALOGUE[r.key]
                w.append({"code": "grant_all_projects", "message": f"Grants {label} on all projects."})
    if new_template is not None and new_template.is_global_scope and not u.role.is_global_scope:
        w.append({"code": "promote_global", "message": "Promotes this person to global scope: they will see every project."})
    for cell in ("users.manage",):
        if cell in before_cells and cell not in after_cells:
            others = [x for x in db.scalars(select(User).where(User.status == "ACTIVE", User.id != u.id)) if cell in x.permission_codes]
            if not others:
                w.append({"code": "last_admin", "message": "Removes the last person who can manage users and access."})
    return w


def _enforce_warnings(warnings: list[dict], confirmed: bool) -> None:
    if warnings and not confirmed:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {"code": "confirm_required", "message": "These changes need an explicit confirmation.", "warnings": warnings})


def _bump(u: User) -> None:
    u.access_version = (u.access_version or 1) + 1


# ------------------------------------------------------------------------------------------------------ endpoints
@router.get("/field-catalogue")
def field_catalogue(_: User = Depends(manager)):
    return {"entities": fld.catalogue(), "record_actions": list(eng.RECORD_ACTIONS), "modes": list(fld.FIELD_MODES)}


@router.get("/records/search")
def search_records(entity: Literal["work_item", "pending_item"], q: str = Query("", max_length=100), project_id: Optional[uuid.UUID] = None,
                   db: Session = Depends(get_db), _: User = Depends(manager)):
    model, col = (WorkItem, WorkItem.title) if entity == "work_item" else (DependencyItem, DependencyItem.description)
    stmt = select(model.id, col, model.project_id).where(col.ilike(f"%{q}%"))
    if project_id:
        stmt = stmt.where(model.project_id == project_id)
    rows = db.execute(stmt.limit(25)).all()
    names = {p.id: p.name for p in db.scalars(select(Project).where(Project.id.in_({r[2] for r in rows})))} if rows else {}
    return [{"key": f"{entity}:{i}", "label": (t or "")[:120], "project": names.get(pid), "project_id": str(pid)} for i, t, pid in rows]


@router.get("/users/{user_id}")
def get_user_access(user_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(manager)):
    return _detail(db, _target(db, user_id, actor))


@router.post("/users/{user_id}/apply")
def apply_changes(user_id: uuid.UUID, body: ApplyIn, db: Session = Depends(get_db), actor: User = Depends(manager)):
    u = _target(db, user_id, actor)
    _check_version(u, body.expected_version)
    before_cells = eng.cells_with(u)
    before = _snapshot(db, u)
    if body.dry_run:
        sim = _simulate(db, u, body.changes)
        after_cells = eng.cells_with(u, rules=sim)
        w = _warnings(db, u, body.changes, before_cells, after_cells)
        return {"dry_run": True, "warnings": w, "delta": _delta(u, before_cells, after_cells), "version": u.access_version}
    sim = _simulate(db, u, body.changes)
    after_cells = eng.cells_with(u, rules=sim)
    w = _warnings(db, u, body.changes, before_cells, after_cells)
    _enforce_warnings(w, body.confirm_dangerous)
    _apply_ops(db, actor, u, body.changes, list(u.access_rules))  # one transaction: any failure above or below leaves nothing written
    _bump(u)
    db.flush()
    db.expire(u, ["access_rules"])
    write_audit(db, actor, "access.apply", "user_access", u.id, before=before, after={**_snapshot(db, u), "reason": body.reason, "warnings": [x["code"] for x in w], "target": u.email})
    db.commit()
    db.refresh(u)
    return {**_detail(db, u), "delta": _delta(u, before_cells, eng.cells_with(u)), "warnings": w}


@router.post("/users/{user_id}/apply-template")
def apply_template(user_id: uuid.UUID, body: TemplateIn, db: Session = Depends(get_db), actor: User = Depends(manager)):
    u = _target(db, user_id, actor)
    if u.is_admin:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Admin accounts do not use a permission set")
    _check_version(u, body.expected_version)
    role = db.get(Role, body.template_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Permission set not found")
    if not actor.is_admin and not {p.code for p in role.permissions if "." in p.code} <= actor.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot assign a permission set that grants more than you hold")
    before_cells = eng.cells_with(u)
    old_role = u.role
    rules_after = list(u.access_rules) if body.keep_rules else []
    after_cells = {p.code for p in role.permissions if "." in p.code}
    after_cells = eng.cells_with(_Probe(u, role), rules=rules_after)
    w = _warnings(db, u, [], before_cells, after_cells, new_template=role)
    delta = {**_delta(u, before_cells, after_cells), "from": old_role.name, "to": role.name}
    if body.dry_run:
        return {"dry_run": True, "warnings": w, "delta": delta, "version": u.access_version}
    _enforce_warnings(w, body.confirm_dangerous)
    before = _snapshot(db, u)
    u.role_id = role.id
    if not body.keep_rules:
        for r in list(u.access_rules):
            db.delete(r)
    _bump(u)
    db.flush()
    db.expire(u, ["access_rules", "role"])
    write_audit(db, actor, "access.apply_template", "user_access", u.id, before=before, after={**_snapshot(db, u), "reason": body.reason, "target": u.email})
    db.commit()
    db.refresh(u)
    return {**_detail(db, u), "delta": delta, "warnings": w}


class _Probe:
    """A user viewed with a different permission set, for what-if answers. Reads only."""
    def __init__(self, u: User, role: Role):
        self.account_type, self.role, self.access_rules, self.id = u.account_type, role, u.access_rules, u.id


@router.post("/users/{user_id}/copy-from")
def copy_from(user_id: uuid.UUID, body: CopyIn, db: Session = Depends(get_db), actor: User = Depends(manager)):
    u = _target(db, user_id, actor)
    src = _target(db, body.source_user_id, actor)
    if u.is_admin or src.is_admin:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Admin accounts cannot be copied from or to")
    if u.account_type != src.account_type:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "You can only copy between accounts of the same type")
    _check_version(u, body.expected_version)
    src_rules = _transient(src.access_rules)
    before_cells = eng.cells_with(u)
    after_cells = eng.cells_with(_Probe(u, src.role), rules=src_rules)
    if not actor.is_admin and not after_cells <= actor.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot copy access that grants more than you hold")
    w = _warnings(db, u, [], before_cells, after_cells, new_template=src.role)
    delta = {**_delta(u, before_cells, after_cells), "from": u.role.name, "to": src.role.name, "rules": len(src_rules)}
    if body.dry_run:
        return {"dry_run": True, "warnings": w, "delta": delta, "version": u.access_version}
    _enforce_warnings(w, body.confirm_dangerous)
    before = _snapshot(db, u)
    u.role_id = src.role_id
    for r in list(u.access_rules):
        db.delete(r)
    for r in src.access_rules:
        if u.account_type == "customer" and (r.scope_type == "customer" and r.scope_id != u.customer_id):
            continue
        db.add(AccessRule(user_id=u.id, scope_type=r.scope_type, scope_id=r.scope_id, kind=r.kind, key=r.key, effect=r.effect, value=r.value, reason=r.reason, created_by=actor.id))
    _bump(u)
    db.flush()
    db.expire(u, ["access_rules", "role"])
    write_audit(db, actor, "access.copy", "user_access", u.id, before=before, after={**_snapshot(db, u), "source": src.email, "reason": body.reason, "target": u.email})
    db.commit()
    db.refresh(u)
    return {**_detail(db, u), "delta": delta, "warnings": w}


@router.delete("/users/{user_id}/rules/{rule_id}")
def revoke_rule(user_id: uuid.UUID, rule_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(manager)):
    u = _target(db, user_id, actor)
    r = db.get(AccessRule, rule_id)
    if r is None or r.user_id != u.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Rule not found")
    before = _snapshot(db, u)
    db.delete(r)
    _bump(u)
    db.flush()
    db.expire(u, ["access_rules"])
    write_audit(db, actor, "access.revoke_rule", "user_access", u.id, before=before, after={**_snapshot(db, u), "target": u.email})
    db.commit()
    db.refresh(u)
    return _detail(db, u)


@router.post("/users/{user_id}/revoke-all")
def revoke_all(user_id: uuid.UUID, body: RevokeAllIn, db: Session = Depends(get_db), actor: User = Depends(manager)):
    u = _target(db, user_id, actor)
    if u.is_admin:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Use the Users screen to change an Admin account")
    if body.confirm_email.strip().lower() != u.email.lower():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Type the person's e-mail to confirm")
    _check_version(u, body.expected_version)
    before = _snapshot(db, u)
    for r in list(u.access_rules):
        db.delete(r)
    db.query(UserProjectAccess).filter(UserProjectAccess.user_id == u.id).delete()
    db.query(UserCustomerAccess).filter(UserCustomerAccess.user_id == u.id).delete()
    n = sessions.revoke_all(db, u.id, "admin") if body.end_sessions else 0
    _bump(u)
    db.flush()
    db.expire(u, ["access_rules"])
    write_audit(db, actor, "access.revoke_all", "user_access", u.id, before=before, after={**_snapshot(db, u), "sessions_ended": n, "reason": body.reason, "target": u.email})
    db.commit()
    db.refresh(u)
    return _detail(db, u)


@router.get("/compare")
def compare(a: uuid.UUID, b: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(manager)):
    ua, ub = _target(db, a, actor), _target(db, b, actor)
    da, dbb = _detail(db, ua), _detail(db, ub)
    ca, cb = set(da["effective"]["cells"]), set(dbb["effective"]["cells"])
    rows = [{"module": m, "action": act, "cell": f"{m}.{act}", "a": f"{m}.{act}" in ca, "b": f"{m}.{act}" in cb, "differs": (f"{m}.{act}" in ca) != (f"{m}.{act}" in cb)}
            for m, (_, acts) in MODULES.items() for act in acts]
    fa, fb = da["fields"], dbb["fields"]
    frows = [{"entity": e, "field": f, "a": fa[e][f], "b": fb[e][f], "differs": fa[e][f] != fb[e][f]} for e in fld.ENTITIES for f in fa[e]]
    ga, gb = da["grants"], dbb["grants"]
    pa, pb = {g["id"]: g for g in ga["projects"]}, {g["id"]: g for g in gb["projects"]}
    ra, rb = {(x["scope_type"], x["scope_id"], x["kind"], x["key"], x["value"]): x for x in da["rules"]}, {(x["scope_type"], x["scope_id"], x["kind"], x["key"], x["value"]): x for x in dbb["rules"]}
    return {
        "a": {"user": da["user"], "template": da["template"]["name"], "version": da["version"]},
        "b": {"user": dbb["user"], "template": dbb["template"]["name"], "version": dbb["version"]},
        "cells": rows, "fields": frows,
        "differences": {"cells": [r["cell"] for r in rows if r["differs"]], "fields": [f"{r['entity']}.{r['field']}" for r in frows if r["differs"]],
                        "projects": sorted(set(pa) ^ set(pb) | {i for i in set(pa) & set(pb) if pa[i]["level"] != pb[i]["level"]}),
                        "rules": sorted("|".join(str(p) for p in k) for k in set(ra) ^ set(rb))},
        "rules": {"a": da["rules"], "b": dbb["rules"]}, "grants": {"a": ga, "b": gb},
    }


@router.post("/preview")
def preview(body: PreviewIn, db: Session = Depends(get_db), actor: User = Depends(admin_only)):
    """Read-only: what this person would see and be able to do. Computed by the same engine as real requests. No session, no impersonation."""
    u = db.get(User, body.user_id)
    if u is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    rules = _simulate(db, u, body.pending) if body.pending and not u.is_admin else None
    pid = body.project_id
    cid = eng.customer_of(db, pid) if pid else None
    cells = eng.cells_with(u, pid, cid, rules)
    mods = {m: [a for a in acts if f"{m}.{a}" in cells] for m, (_, acts) in MODULES.items()}
    fields = {e: fld.field_modes(u, e, pid, cid, rules) for e in fld.ENTITIES}
    customer_view = None
    if u.account_type == "customer":
        customer_view = fields
    else:  # what a customer user of the same customer would see, with the same rules shape
        customer_view = {e: {f["key"]: ("hidden" if f["internal_only"] else "read") for f in c["fields"]} for e, c in ((x["entity"], x) for x in fld.catalogue())}
    allowed = accessible_project_ids(db, u)
    q = select(Project.id, Project.name, Project.customer_id)
    if allowed is not None:
        q = q.where(Project.id.in_(allowed))
    projects = [{"id": str(i), "name": n, "customer_id": str(c), "level": project_access_level(db, u, i)} for i, n, c in db.execute(q.order_by(Project.name).limit(200)).all()]
    write_audit(db, actor, "access.preview", "user_access", u.id, after={"target": u.email, "with_pending": len(body.pending), "project_id": str(pid) if pid else None})
    db.commit()
    return {
        "read_only": True, "with_pending": bool(body.pending),
        "user": {"id": str(u.id), "full_name": u.full_name, "email": u.email, "account_type": u.account_type, "designation": u.designation, "customer_id": str(u.customer_id) if u.customer_id else None},
        "cells": sorted(cells), "modules": mods, "module_labels": {m: v[0] for m, v in MODULES.items()}, "action_labels": ACTIONS,
        "fields": fields, "field_catalogue": fld.catalogue(), "customer_view": customer_view, "projects": projects,
        "all_projects": allowed is None,
    }
