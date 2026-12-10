"""Customers in support and implementation.

A customer uses departments (Base, ERP, PLM, PPC, Finance ...), each in implementation or in support, with a support type. Allocation roles
(the columns of the allocation sheet: Support Execution, Escalation Manager, BI Consultant, Account Manager ...) are filled per customer
department, per customer, or as a team default; the most specific one wins. Support tasks belong to a customer department, carry a unique ref
and go to the person who holds their role there; with nobody named they wait in that role's queue.
"""

import uuid
from datetime import date, timedelta
from typing import Optional

import secrets

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.audit import write_audit
from app.core.storage import get_storage
from app.core.deps import current_user, get_db, internal_only
from app.db.base import utcnow
from app.models import Customer, Department, Project, User
from app.models.governance import HierarchyTeam
from app.models.master import ProjectDepartment
from app.models.support import (
    ENGAGEMENTS, ISSUE_TYPES, PENDING_WITH, PRIORITIES, RAISED_BY, REPORT_PRIORITIES, SUPPORT_TYPES, TASK_OPEN, TASK_STATUSES, TEAMS,
    CustomerDepartment, SupportAssignment, SupportFile, SupportRole, SupportTask,
)

router = APIRouter()

# The allocation sheet's columns, as the starting list of roles. Admins can rename, add or switch them off.
DEFAULT_ROLES = (
    ("support_exec_1", "Support Execution 1", "Support execution", "support", 1),
    ("support_exec_2", "Support Execution 2", "Support execution", "support", 1),
    ("bi_consultant", "BI Consultant", "Reports & BI", "support", 1),
    ("escalation_manager", "Escalation Manager", "Escalation", "support", 2),
    ("impl_exec_1", "Implementation Execution 1", "Implementation", "implementation", 1),
    ("impl_exec_2", "Implementation Execution 2", "Implementation", "implementation", 1),
    ("impl_exec_3", "Implementation Execution 3", "Implementation", "implementation", 1),
    ("project_manager", "Project Manager", "Project management", "implementation", 2),
    ("account_manager", "Account Manager", "Account management", "management", 3),
    ("customer_success", "Customer Success Manager", "Customer success", "management", 3),
    ("vp", "VP", "Leadership", "management", 4),
)


def _editor(user: User) -> None:
    if not (_manages(user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only people who manage customers can change the allocation")


def roles(db: Session) -> list[SupportRole]:
    rows = list(db.scalars(select(SupportRole).order_by(SupportRole.position, SupportRole.name)))
    if not rows:  # first use: the allocation sheet's columns
        for i, (code, name, fn, side, level) in enumerate(DEFAULT_ROLES):
            db.add(SupportRole(code=code, name=name, function=fn, side=side, level=level, position=i))
        db.commit()
        rows = list(db.scalars(select(SupportRole).order_by(SupportRole.position, SupportRole.name)))
    return rows


def _role_out(r: SupportRole) -> dict:
    return {"id": str(r.id), "code": r.code, "name": r.name, "function": r.function, "side": r.side, "level": r.level, "is_active": r.is_active}


def _names(db: Session, ids) -> dict:
    ids = {i for i in ids if i}
    return {u.id: u for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}


def _person(u: User | None) -> dict | None:
    return {"id": str(u.id), "name": u.full_name, "designation": u.designation, "status": u.status} if u else None


def resolve(db: Session, customer_id: uuid.UUID, rows: list[CustomerDepartment]) -> dict:
    """For every department of a customer: role -> (user id, where it came from). Order: named on the department, the whole customer, the team default."""
    asg = list(db.scalars(select(SupportAssignment).where(SupportAssignment.customer_id == customer_id)))
    teams = {r.team_id for r in rows if r.team_id}
    tasg = list(db.scalars(select(SupportAssignment).where(SupportAssignment.team_id.in_(teams)))) if teams else []
    whole = {a.role_id: a.user_id for a in asg if a.department_id is None}
    out: dict = {}
    for r in rows:
        mine = {a.role_id: a.user_id for a in asg if a.department_id == r.department_id}
        team = {a.role_id: a.user_id for a in tasg if a.team_id == r.team_id}
        got: dict = {}
        for rid in set(mine) | set(whole) | set(team):
            if rid in mine:
                got[rid] = (mine[rid], "dedicated")
            elif rid in whole:
                got[rid] = (whole[rid], "customer")
            else:
                got[rid] = (team[rid], "team")
        out[r.department_id] = got
    return out


def holder(db: Session, customer_id: uuid.UUID, department_id: uuid.UUID | None, role_id: uuid.UUID | None) -> uuid.UUID | None:
    """Who a new task goes to: the person holding its role for that customer department (or the whole customer)."""
    if not role_id:
        return None
    if department_id:
        cd = db.scalar(select(CustomerDepartment).where(CustomerDepartment.customer_id == customer_id, CustomerDepartment.department_id == department_id))
        if cd:
            hit = resolve(db, customer_id, [cd]).get(department_id, {}).get(role_id)
            return hit[0] if hit else None
    a = db.scalar(select(SupportAssignment).where(SupportAssignment.customer_id == customer_id, SupportAssignment.department_id.is_(None), SupportAssignment.role_id == role_id))
    return a.user_id if a else None


def _customer_or_404(db: Session, cid: uuid.UUID, user: User) -> Customer:
    c = db.get(Customer, cid)
    if c is None or (user.account_type == "customer" and user.customer_id != cid):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Customer not found")
    return c


def _counts(db: Session, customer_ids=None) -> dict:
    today = date.today()
    rows = db.execute(select(SupportTask.customer_id, SupportTask.department_id, SupportTask.due_date).where(SupportTask.status.in_(TASK_OPEN), *( [SupportTask.customer_id.in_(customer_ids)] if customer_ids is not None else []))).all()
    out: dict = {}
    for cid, did, due in rows:
        for k in ((cid, None), (cid, did)):
            o = out.setdefault(k, {"open": 0, "overdue": 0})
            o["open"] += 1
            if due and due < today:
                o["overdue"] += 1
    return out


# ------------------------------------------------------------------------------------------------ roles
@router.get("/roles")
def list_roles(db: Session = Depends(get_db), user: User = Depends(internal_only)):
    return {"items": [_role_out(r) for r in roles(db)]}


class RoleIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    function: str = Field(min_length=1, max_length=80)
    side: str = Field("support", pattern="^(support|implementation|management)$")
    level: int = Field(1, ge=1, le=9)
    is_active: bool = True


@router.post("/roles", status_code=status.HTTP_201_CREATED)
def add_role(body: RoleIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    _editor(user)
    base = "".join(ch if ch.isalnum() else "_" for ch in body.name.lower()).strip("_")[:30] or "role"
    code, n = base, 1
    while db.scalar(select(SupportRole).where(SupportRole.code == code)):
        n += 1
        code = f"{base}_{n}"
    r = SupportRole(code=code, name=body.name.strip(), function=body.function.strip(), side=body.side, level=body.level, is_active=body.is_active,
                    position=(db.scalar(select(func.max(SupportRole.position))) or 0) + 1)
    db.add(r)
    write_audit(db, user, "create", "support_role", None, after={"name": r.name})
    db.commit()
    return _role_out(r)


@router.patch("/roles/{rid}")
def edit_role(rid: uuid.UUID, body: RoleIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    _editor(user)
    r = db.get(SupportRole, rid)
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Role not found")
    r.name, r.function, r.side, r.level, r.is_active = body.name.strip(), body.function.strip(), body.side, body.level, body.is_active
    write_audit(db, user, "update", "support_role", r.id, after={"name": r.name, "active": r.is_active})
    db.commit()
    return _role_out(r)


# ------------------------------------------------------------------------------------------------ customers
@router.get("/customers")
def list_customers(engagement: Optional[str] = None, support_type: Optional[str] = None, q: Optional[str] = None,
                   db: Session = Depends(get_db), user: User = Depends(internal_only)):
    cs = list(db.scalars(select(Customer).where(Customer.status == "ACTIVE").order_by(Customer.name)))
    cds = list(db.scalars(select(CustomerDepartment)))
    depts = {d.id: d.name for d in db.scalars(select(Department))}
    by: dict = {}
    for r in cds:
        by.setdefault(r.customer_id, []).append(r)
    counts = _counts(db)
    projects = dict(db.execute(select(Project.customer_id, func.count()).group_by(Project.customer_id)).all())
    key_roles = [r for r in roles(db) if r.is_active]
    items = []
    for c in cs:
        mine = sorted(by.get(c.id, []), key=lambda r: (r.position, depts.get(r.department_id, "")))
        if engagement and (c.engagement or "") != engagement and not any(r.engagement == engagement for r in mine):
            continue
        if support_type and (c.support_type or "") != support_type and not any(r.support_type == support_type for r in mine):
            continue
        if q and q.lower() not in f"{c.name} {c.code}".lower():
            continue
        cnt = counts.get((c.id, None), {})
        people = _key_people(db, c.id, mine, key_roles)
        items.append({"id": str(c.id), "code": c.code, "name": c.name, "engagement": c.engagement, "support_type": c.support_type,
                      "report_priority": c.report_priority, "people": people,
                      "user_count": len({u["id"] for p in people for u in p["users"]}),
                      "departments": [{"name": depts.get(r.department_id, "?"), "engagement": r.engagement, "support_type": r.support_type} for r in mine],
                      "projects": projects.get(c.id, 0), "open_tasks": cnt.get("open", 0), "overdue_tasks": cnt.get("overdue", 0)})
    return {"items": items, "roles": [_role_out(r) for r in key_roles], "can_edit": _manages(user)}


def _key_people(db: Session, customer_id: uuid.UUID, rows: list[CustomerDepartment], key_roles: list[SupportRole]) -> list[dict]:
    """For the Customer Hub: each role and the distinct people holding it across the customer's departments (or for the whole customer)."""
    res = resolve(db, customer_id, rows)
    whole = {a.role_id: a.user_id for a in db.scalars(select(SupportAssignment).where(SupportAssignment.customer_id == customer_id, SupportAssignment.department_id.is_(None)))}
    out = []
    for r in key_roles:
        ids = list(dict.fromkeys([v[r.id][0] for v in res.values() if r.id in v] + ([whole[r.id]] if r.id in whole else [])))
        if ids:
            names = _names(db, ids)
            users = [{"id": str(i), "name": names[i].full_name, "designation": names[i].designation} for i in ids if i in names]
            out.append({"role_id": str(r.id), "code": r.code, "role": r.name, "names": [u["name"] for u in users], "users": users})
    return out


def _workspace(db: Session, c: Customer, user: User) -> dict:
    rows = sorted(db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id == c.id)), key=lambda r: r.position)
    depts = {d.id: d for d in db.scalars(select(Department))}
    teams = {t.id: t.name for t in db.scalars(select(HierarchyTeam))}
    res = resolve(db, c.id, rows)
    whole = list(db.scalars(select(SupportAssignment).where(SupportAssignment.customer_id == c.id, SupportAssignment.department_id.is_(None))))
    ids = {a.user_id for a in whole} | {v[0] for d in res.values() for v in d.values()}
    people = _names(db, ids)
    counts = _counts(db, [c.id])
    projects = list(db.scalars(select(Project).where(Project.customer_id == c.id).order_by(Project.code)))
    pdept: dict = {}
    for pid, did in db.execute(select(ProjectDepartment.project_id, ProjectDepartment.department_id).where(ProjectDepartment.project_id.in_([p.id for p in projects]))).all() if projects else []:
        pdept.setdefault(did, []).append(pid)
    pmap = {p.id: {"id": str(p.id), "code": p.code, "name": p.name, "status": p.status} for p in projects}
    out_rows = []
    for r in rows:
        d = depts.get(r.department_id)
        slots = {str(rid): {"user": _person(people.get(uid)), "source": src} for rid, (uid, src) in res.get(r.department_id, {}).items()}
        cnt = counts.get((c.id, r.department_id), {})
        out_rows.append({"id": str(r.id), "department": {"id": str(r.department_id), "name": d.name if d else "?", "code": d.code if d else ""},
                         "engagement": r.engagement, "support_type": r.support_type, "report_priority": r.report_priority, "team": {"id": str(r.team_id), "name": teams.get(r.team_id)} if r.team_id else None,
                         "notes": r.notes, "slots": slots, "open_tasks": cnt.get("open", 0), "overdue_tasks": cnt.get("overdue", 0),
                         "projects": [pmap[p] for p in pdept.get(r.department_id, []) if p in pmap]})
    return {
        "customer": {"id": str(c.id), "code": c.code, "name": c.name, "engagement": c.engagement, "support_type": c.support_type, "report_priority": c.report_priority},
        "can_edit": _manages(user),
        "roles": [_role_out(r) for r in roles(db)],
        "departments": out_rows,
        "customer_slots": {str(a.role_id): _person(people.get(a.user_id)) for a in whole},
        "projects": list(pmap.values()),
        "open_tasks": counts.get((c.id, None), {}).get("open", 0),
    }


@router.get("/customers/{cid}")
def get_customer(cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    return _workspace(db, _customer_or_404(db, cid, user), user)


class CustomerPatch(BaseModel):
    engagement: Optional[str] = None
    support_type: Optional[str] = None
    report_priority: Optional[str] = None


@router.patch("/customers/{cid}")
def patch_customer(cid: uuid.UUID, body: CustomerPatch, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    _editor(user)
    c = _customer_or_404(db, cid, user)
    before = {"engagement": c.engagement, "support_type": c.support_type, "report_priority": c.report_priority}
    for f in body.model_fields_set:
        v = getattr(body, f) or None
        if f == "engagement" and v and v not in ENGAGEMENTS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pick Implementation, Support, On hold or Drop")
        if f == "support_type" and v and v not in SUPPORT_TYPES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown support type")
        if f == "report_priority" and v and v not in REPORT_PRIORITIES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown report priority")
        setattr(c, f, v)
    write_audit(db, user, "update", "customer_support", c.id, before=before, after={"engagement": c.engagement, "support_type": c.support_type, "report_priority": c.report_priority})
    db.commit()
    return _workspace(db, c, user)


class DeptIn(BaseModel):
    department_id: uuid.UUID
    engagement: str = "support"
    support_type: Optional[str] = None
    report_priority: Optional[str] = None
    team_id: Optional[uuid.UUID] = None
    notes: Optional[str] = Field(None, max_length=2000)


class DeptsIn(BaseModel):
    departments: list[DeptIn] = Field(max_length=60)


@router.put("/customers/{cid}/departments")
def save_departments(cid: uuid.UUID, body: DeptsIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """The customer's departments as a whole, in display order. A department taken away also loses its named people."""
    _editor(user)
    c = _customer_or_404(db, cid, user)
    seen = set()
    for d in body.departments:
        if d.department_id in seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A department is listed twice")
        seen.add(d.department_id)
        if db.get(Department, d.department_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown department")
        if d.engagement not in ENGAGEMENTS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pick Implementation, Support, On hold or Drop")
        if d.support_type and d.support_type not in SUPPORT_TYPES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown support type")
        if d.report_priority and d.report_priority not in REPORT_PRIORITIES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown report priority")
        if d.team_id and db.get(HierarchyTeam, d.team_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown team")
    old = {r.department_id: r for r in db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id == c.id))}
    for i, d in enumerate(body.departments):
        r = old.get(d.department_id)
        if r is None:
            r = CustomerDepartment(customer_id=c.id, department_id=d.department_id)
            db.add(r)
        r.engagement, r.support_type, r.team_id, r.notes, r.position = d.engagement, d.support_type or None, d.team_id, (d.notes or "").strip() or None, i
        r.report_priority = d.report_priority or None
    gone = [k for k in old if k not in seen]
    for k in gone:
        db.delete(old[k])
    if gone:
        db.query(SupportAssignment).filter(SupportAssignment.customer_id == c.id, SupportAssignment.department_id.in_(gone)).delete(synchronize_session=False)
    write_audit(db, user, "update", "customer_departments", c.id, after={"departments": len(body.departments)})
    db.commit()
    return _workspace(db, c, user)


class SlotIn(BaseModel):
    role_id: uuid.UUID
    department_id: Optional[uuid.UUID] = None  # empty = the whole customer
    user_id: Optional[uuid.UUID] = None  # empty = nobody named here (it inherits)


class SlotsIn(BaseModel):
    slots: list[SlotIn] = Field(max_length=400)


def _check_person(db: Session, uid: uuid.UUID, customer_id: uuid.UUID | None) -> None:
    u = db.get(User, uid)
    if u is None or u.status != "ACTIVE":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be allocated")
    if u.account_type == "customer" and u.customer_id != customer_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer's own people can only be allocated to that customer")


@router.put("/customers/{cid}/slots")
def save_slots(cid: uuid.UUID, body: SlotsIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """Sets the named people for this customer: per department (dedicated) or for the whole customer. Each sent slot replaces what was there."""
    _editor(user)
    c = _customer_or_404(db, cid, user)
    mine = {r.department_id for r in db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id == c.id))}
    valid = {r.id for r in roles(db)}
    for s in body.slots:
        if s.role_id not in valid:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role")
        if s.department_id and s.department_id not in mine:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Add the department to the customer first")
        if s.user_id:
            _check_person(db, s.user_id, c.id)
        q = db.query(SupportAssignment).filter(SupportAssignment.customer_id == c.id, SupportAssignment.role_id == s.role_id,
                                               SupportAssignment.department_id == s.department_id if s.department_id else SupportAssignment.department_id.is_(None))
        q.delete(synchronize_session=False)
        if s.user_id:
            db.add(SupportAssignment(customer_id=c.id, department_id=s.department_id, role_id=s.role_id, user_id=s.user_id))
    write_audit(db, user, "update", "customer_allocation", c.id, after={"slots": len(body.slots)})
    db.commit()
    return _workspace(db, c, user)


# ------------------------------------------------------------------------------------------------ team defaults
@router.get("/teams")
def list_teams(db: Session = Depends(get_db), user: User = Depends(internal_only)):
    ts = list(db.scalars(select(HierarchyTeam).where(HierarchyTeam.kind == "wfx").order_by(HierarchyTeam.name)))
    asg = list(db.scalars(select(SupportAssignment).where(SupportAssignment.team_id.is_not(None))))
    people = _names(db, [a.user_id for a in asg])
    used = dict(db.execute(select(CustomerDepartment.team_id, func.count()).where(CustomerDepartment.team_id.is_not(None)).group_by(CustomerDepartment.team_id)).all())
    return {"items": [{"id": str(t.id), "name": t.name, "customers": used.get(t.id, 0),
                       "slots": {str(a.role_id): _person(people.get(a.user_id)) for a in asg if a.team_id == t.id}} for t in ts]}


@router.put("/teams/{tid}/slots")
def save_team_slots(tid: uuid.UUID, body: SlotsIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """A team's default person per role, used by every customer department the team serves unless someone is named there."""
    _editor(user)
    t = db.get(HierarchyTeam, tid)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found")
    valid = {r.id for r in roles(db)}
    for s in body.slots:
        if s.role_id not in valid:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role")
        if s.user_id:
            _check_person(db, s.user_id, None)
        db.query(SupportAssignment).filter(SupportAssignment.team_id == t.id, SupportAssignment.role_id == s.role_id).delete(synchronize_session=False)
        if s.user_id:
            db.add(SupportAssignment(team_id=t.id, role_id=s.role_id, user_id=s.user_id))
    write_audit(db, user, "update", "team_allocation", t.id, after={"slots": len(body.slots)})
    db.commit()
    return list_teams(db, user)


# ------------------------------------------------------------------------------------------------ support tasks
def _iso(d):
    return d.isoformat() if d else None


def _task_out(t: SupportTask, people: dict, depts: dict, roles_: dict, customers: dict, me: User, slots: dict | None = None, files: int = 0) -> dict:
    today = date.today()
    finish = t.revised_finish or t.due_date
    late = t.status in TASK_OPEN and finish is not None and finish < today
    named = {}
    for rid, (uid, src) in (slots or {}).items():
        named[str(rid)] = {"user": _person(people.get(uid)), "source": src}
    c = customers.get(t.customer_id)
    return {
        "id": str(t.id), "ref": t.ref, "title": t.title, "description": t.description, "external_ref": t.external_ref,
        "customer": {"id": str(t.customer_id), "name": c.name if c else "?", "code": c.code if c else ""},
        "department": {"id": str(t.department_id), "name": depts.get(t.department_id, "?")} if t.department_id else None,
        "role": {"id": str(t.role_id), "name": roles_[t.role_id].name, "function": roles_[t.role_id].function} if t.role_id in roles_ else None,
        "assignee": _person(people.get(t.assignee_id)), "status": t.status, "priority": t.priority, "due_date": t.due_date.isoformat() if t.due_date else None,
        "done_on": t.done_on.isoformat() if t.done_on else None, "overdue": late, "days_late": (today - finish).days if late else 0,
        "effort_estimate_h": t.effort_estimate_h, "effort_logged_h": t.effort_logged_h, "customer_visible": t.customer_visible,
        "can_edit": _can_edit_task(t, me), "created_at": t.created_at.isoformat() if t.created_at else None,
        "issue_type": t.issue_type, "raised_by": t.raised_by, "pending_with": t.pending_with, "assigned_team": t.assigned_team,
        "remarks": t.remarks, "report_priority": t.report_priority, "planned_start": _iso(t.planned_start), "revised_finish": _iso(t.revised_finish),
        "actual_start": _iso(t.actual_start), "people": named, "extra": t.extra or {}, "files": files,
    }


def _task_slots(db: Session, ts: list[SupportTask]) -> dict:
    """For each task, who holds each role on it: named on the task itself, else the customer department's allocation (dedicated, customer-wide, team)."""
    by_customer: dict = {}
    for cid in {t.customer_id for t in ts}:
        rows = list(db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id == cid)))
        res = resolve(db, cid, rows)
        whole = {a.role_id: (a.user_id, "customer") for a in db.scalars(select(SupportAssignment).where(SupportAssignment.customer_id == cid, SupportAssignment.department_id.is_(None)))}
        by_customer[cid] = (res, whole)
    out = {}
    for t in ts:
        res, whole = by_customer[t.customer_id]
        slots = dict(res.get(t.department_id, {})) if t.department_id else dict(whole)
        for rid, uid in (t.people or {}).items():
            try:
                r, u = uuid.UUID(rid), uuid.UUID(uid) if uid else None
            except (ValueError, TypeError):
                continue
            if u:
                slots[r] = (u, "task")
            else:
                slots.pop(r, None)
        out[t.id] = slots
    return out


def _out_many(db: Session, ts: list[SupportTask], me: User) -> list[dict]:
    slots = _task_slots(db, ts) if ts else {}
    people = _names(db, [t.assignee_id for t in ts] + [u for s_ in slots.values() for u, _ in s_.values()])
    depts = {d.id: d.name for d in db.scalars(select(Department))}
    rs = {r.id: r for r in db.scalars(select(SupportRole))}
    cs = {c.id: c for c in db.scalars(select(Customer).where(Customer.id.in_({t.customer_id for t in ts})))} if ts else {}
    nfiles = dict(db.execute(select(SupportFile.task_id, func.count()).where(SupportFile.task_id.in_([t.id for t in ts])).group_by(SupportFile.task_id)).all()) if ts else {}
    return [_task_out(t, people, depts, rs, cs, me, slots.get(t.id), nfiles.get(t.id, 0)) for t in ts]


def _manages(u: User) -> bool:
    """May change any support customer's set-up and any support task: admins, master editors and the product team."""
    return u.is_admin or "master:write" in u.permission_codes or u.in_product_team


def _can_edit_task(t: SupportTask, me: User) -> bool:
    if me.account_type == "customer":
        return t.assignee_id == me.id
    return _manages(me) or t.assignee_id in (None, me.id) or t.created_by == me.id


def _sees(t: SupportTask, me: User) -> bool:
    if me.account_type == "customer":  # a customer sees only what is given to them, for their own company
        return t.customer_id == me.customer_id and t.assignee_id == me.id and t.customer_visible
    return True


def _next_ref(db: Session, c: Customer) -> tuple[str, int]:
    seq = (db.scalar(select(func.max(SupportTask.seq)).where(SupportTask.customer_id == c.id)) or 0) + 1
    code = "".join(ch for ch in (c.code or "CUS").upper() if ch.isalnum())[:12] or "CUS"
    ref = f"{code}-S-{seq:04d}"
    while db.scalar(select(SupportTask.id).where(SupportTask.ref == ref)):  # never reuse a number, even across customers with the same code
        seq += 1
        ref = f"{code}-S-{seq:04d}"
    return ref, seq


class TaskIn(BaseModel):
    customer_id: uuid.UUID
    department_id: Optional[uuid.UUID] = None
    role_id: Optional[uuid.UUID] = None
    title: str = Field(min_length=1, max_length=300)
    description: Optional[str] = Field(None, max_length=8000)
    external_ref: Optional[str] = Field(None, max_length=60)
    priority: str = "medium"
    assignee_id: Optional[uuid.UUID] = None  # empty = whoever holds the role there; nobody = the role's queue
    due_date: Optional[date] = None
    effort_estimate_h: Optional[float] = Field(None, ge=0, le=10000)
    customer_visible: bool = True
    issue_type: Optional[str] = None
    raised_by: Optional[str] = None
    pending_with: Optional[str] = None
    assigned_team: Optional[str] = None
    remarks: Optional[str] = Field(None, max_length=8000)
    report_priority: Optional[str] = None
    planned_start: Optional[date] = None
    revised_finish: Optional[date] = None
    actual_start: Optional[date] = None
    people: Optional[dict[str, Optional[uuid.UUID]]] = None
    extra: Optional[dict[str, Optional[str | float | int | bool]]] = None


VOCAB = {"issue_type": (ISSUE_TYPES, "issue type"), "raised_by": (RAISED_BY, "raised by"), "pending_with": (PENDING_WITH, "pending with"),
         "assigned_team": (TEAMS, "team"), "report_priority": (REPORT_PRIORITIES, "report priority")}
PLAIN = ("title", "description", "external_ref", "due_date", "effort_estimate_h", "effort_logged_h", "customer_visible", "remarks", "planned_start",
         "revised_finish", "actual_start", "issue_type", "raised_by", "pending_with", "assigned_team", "report_priority")


def _check_fields(db: Session, body, given: set, c: Customer) -> None:
    for f, (allowed, what) in VOCAB.items():
        v = getattr(body, f, None)
        if f in given and v and v not in allowed:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown {what}: {v}")
    if "people" in given and body.people:
        valid = {str(r.id) for r in roles(db)}
        for rid, uid in body.people.items():
            if rid not in valid:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role")
            if uid:
                _check_person(db, uid, c.id)
    if "extra" in given and body.extra:
        keys = {col["key"] for col in _columns(c)["columns"]}
        for k, v in body.extra.items():
            if k not in keys:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown column {k}")
            if isinstance(v, str) and len(v) > 2000:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A value is too long")


def _apply(t: SupportTask, body, given: set) -> None:
    for f in PLAIN:
        if f in given:
            v = getattr(body, f)
            setattr(t, f, (v.strip() or None) if isinstance(v, str) and f not in ("description", "remarks") else v)
    if "people" in given:
        cur = dict(t.people or {})
        for rid, uid in (body.people or {}).items():
            if uid:
                cur[rid] = str(uid)
            else:
                cur.pop(rid, None)
        t.people = cur or None
    if "extra" in given:
        cur = dict(t.extra or {})
        for k, v in (body.extra or {}).items():
            if v in (None, ""):
                cur.pop(k, None)
            else:
                cur[k] = v
        t.extra = cur or None


class TaskPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = Field(None, max_length=8000)
    external_ref: Optional[str] = Field(None, max_length=60)
    status: Optional[str] = None
    priority: Optional[str] = None
    assignee_id: Optional[uuid.UUID] = None
    role_id: Optional[uuid.UUID] = None
    department_id: Optional[uuid.UUID] = None
    due_date: Optional[date] = None
    effort_estimate_h: Optional[float] = Field(None, ge=0, le=10000)
    effort_logged_h: Optional[float] = Field(None, ge=0, le=10000)
    customer_visible: Optional[bool] = None
    issue_type: Optional[str] = None
    raised_by: Optional[str] = None
    pending_with: Optional[str] = None
    assigned_team: Optional[str] = None
    remarks: Optional[str] = Field(None, max_length=8000)
    report_priority: Optional[str] = None
    planned_start: Optional[date] = None
    revised_finish: Optional[date] = None
    actual_start: Optional[date] = None
    done_on: Optional[date] = None  # the actual finish; set by itself when the task is completed
    people: Optional[dict[str, Optional[uuid.UUID]]] = None
    extra: Optional[dict[str, Optional[str | float | int | bool]]] = None


def _tell(db: Session, t: SupportTask, uid: uuid.UUID | None, actor: User) -> None:
    if not uid or uid == actor.id:
        return
    u = db.get(User, uid)
    if u is None:
        return
    from app.core.escalation import notify

    notify(db, u, "assignment", f"Support task {t.ref} is yours", f"{actor.full_name} gave you {t.ref}: {t.title}", "/my-tasks?tab=support", None)


@router.get("/tasks")
def list_tasks(customer_id: Optional[uuid.UUID] = None, department_id: Optional[uuid.UUID] = None, assignee_id: Optional[uuid.UUID] = None,
               open_only: bool = True, db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(SupportTask)
    if user.account_type == "customer":
        q = q.where(SupportTask.customer_id == user.customer_id, SupportTask.assignee_id == user.id, SupportTask.customer_visible.is_(True))
    if customer_id:
        q = q.where(SupportTask.customer_id == customer_id)
    if department_id:
        q = q.where(SupportTask.department_id == department_id)
    if assignee_id:
        q = q.where(SupportTask.assignee_id == assignee_id)
    if open_only:
        q = q.where(SupportTask.status.in_(TASK_OPEN))
    ts = list(db.scalars(q.order_by(SupportTask.due_date.is_(None), SupportTask.due_date, SupportTask.seq).limit(2000)))
    return {"items": _out_many(db, ts, user)}


@router.get("/my-tasks")
def my_tasks(include_done: bool = False, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Support tasks given to me, plus (for staff) unassigned tasks waiting in a queue whose role I hold for that customer department."""
    q = select(SupportTask).where(SupportTask.assignee_id == user.id)
    if user.account_type == "customer":
        q = q.where(SupportTask.customer_id == user.customer_id, SupportTask.customer_visible.is_(True))
    if not include_done:
        q = q.where(SupportTask.status.in_(TASK_OPEN))
    mine = list(db.scalars(q))
    queue: list[SupportTask] = []
    if user.account_type != "customer":
        waiting = list(db.scalars(select(SupportTask).where(SupportTask.assignee_id.is_(None), SupportTask.status.in_(TASK_OPEN))))
        for t in waiting:
            if holder(db, t.customer_id, t.department_id, t.role_id) == user.id:
                queue.append(t)
    key = lambda t: (t.due_date is None, t.due_date or date.max, t.seq)  # noqa: E731
    items = _out_many(db, sorted(mine, key=key), user)
    q_items = _out_many(db, sorted(queue, key=key), user)
    return {"as_of": date.today().isoformat(), "items": items, "queue": q_items,
            "counts": {"open": sum(1 for i in items if i["status"] in TASK_OPEN), "overdue": sum(1 for i in items if i["overdue"]), "queue": len(q_items)}}


@router.post("/tasks", status_code=status.HTTP_201_CREATED)
def create_task(body: TaskIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    c = _customer_or_404(db, body.customer_id, user)
    if body.department_id and not db.scalar(select(CustomerDepartment.id).where(CustomerDepartment.customer_id == c.id, CustomerDepartment.department_id == body.department_id)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That department is not set up for this customer")
    if body.priority not in PRIORITIES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown priority")
    if body.role_id and db.get(SupportRole, body.role_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role")
    who = body.assignee_id if "assignee_id" in body.model_fields_set else holder(db, c.id, body.department_id, body.role_id)
    if who:
        _check_person(db, who, c.id)
    given = body.model_fields_set
    _check_fields(db, body, given, c)
    ext = (body.external_ref or "").strip() or None
    if ext and db.scalar(select(SupportTask.ref).where(SupportTask.customer_id == c.id, func.lower(SupportTask.external_ref) == ext.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Issue ID {ext} is already on a task of {c.name}")
    ref, seq = _next_ref(db, c)
    t = SupportTask(ref=ref, seq=seq, customer_id=c.id, department_id=body.department_id, role_id=body.role_id, title=body.title.strip(),
                    description=body.description, external_ref=ext, priority=body.priority, assignee_id=who,
                    due_date=body.due_date, effort_estimate_h=body.effort_estimate_h, customer_visible=body.customer_visible, created_by=user.id, status="open")
    _apply(t, body, given - {"title", "external_ref"})
    if t.raised_by is None:
        t.raised_by = "impl"
    if t.assigned_team is None and t.role_id:
        r = db.get(SupportRole, t.role_id)
        t.assigned_team = "impl" if r and r.side == "implementation" else "support" if r and r.side == "support" else None
    db.add(t)
    db.flush()
    write_audit(db, user, "create", "support_task", t.id, after={"ref": t.ref, "title": t.title})
    _tell(db, t, who, user)
    db.commit()
    return _out_many(db, [t], user)[0]


@router.get("/tasks/{tid}")
def get_task(tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = db.get(SupportTask, tid)
    if t is None or not _sees(t, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return _out_many(db, [t], user)[0]


@router.patch("/tasks/{tid}")
def update_task(tid: uuid.UUID, body: TaskPatch, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = db.get(SupportTask, tid)
    if t is None or not _sees(t, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    if not _can_edit_task(t, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person it is assigned to, its creator or a customer manager can change it")
    given = body.model_fields_set
    if user.account_type == "customer" and given - {"status", "effort_logged_h", "remarks"}:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can update the status of your own tasks")
    c = db.get(Customer, t.customer_id)
    _check_fields(db, body, given, c)
    if "external_ref" in given and body.external_ref and body.external_ref.strip().lower() != (t.external_ref or "").lower():
        if db.scalar(select(SupportTask.ref).where(SupportTask.customer_id == t.customer_id, func.lower(SupportTask.external_ref) == body.external_ref.strip().lower())):
            raise HTTPException(status.HTTP_409_CONFLICT, f"Issue ID {body.external_ref.strip()} is already on another task")
    before = {"status": t.status, "assignee": str(t.assignee_id) if t.assignee_id else None}
    if "status" in given:
        if body.status not in TASK_STATUSES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown status")
        if body.status == "done" and t.status != "done":
            if not db.scalar(select(func.count()).select_from(SupportFile).where(SupportFile.task_id == t.id)):
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Attach the proof to complete the task")
            t.done_on, t.closed_at = date.today(), utcnow()
        elif body.status in TASK_OPEN:
            t.done_on, t.closed_at = None, None
        t.status = body.status
    if "done_on" in given and t.status == "done" and body.done_on:
        t.done_on = body.done_on
    if "priority" in given:
        if body.priority not in PRIORITIES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown priority")
        t.priority = body.priority
    if "department_id" in given:
        if body.department_id and not db.scalar(select(CustomerDepartment.id).where(CustomerDepartment.customer_id == t.customer_id, CustomerDepartment.department_id == body.department_id)):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That department is not set up for this customer")
        t.department_id = body.department_id
    if "role_id" in given:
        if body.role_id and db.get(SupportRole, body.role_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown role")
        t.role_id = body.role_id
    if "assignee_id" in given and body.assignee_id != t.assignee_id:
        if body.assignee_id:
            _check_person(db, body.assignee_id, t.customer_id)
        t.assignee_id = body.assignee_id
        _tell(db, t, body.assignee_id, user)
    _apply(t, body, given - {"status", "done_on"})
    if not t.title:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The issue description cannot be empty")
    write_audit(db, user, "update", "support_task", t.id, before=before, after={"status": t.status, "assignee": str(t.assignee_id) if t.assignee_id else None})
    db.commit()
    return _out_many(db, [t], user)[0]


@router.delete("/tasks/{tid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    t = db.get(SupportTask, tid)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    if not (user.is_admin or t.created_by == user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only its creator or an Admin can delete it")
    write_audit(db, user, "delete", "support_task", t.id, before={"ref": t.ref, "title": t.title})
    db.delete(t)
    db.commit()


# ------------------------------------------------------------------------------------------------ workload
@router.get("/workload")
def workload(customer_id: Optional[uuid.UUID] = None, function: Optional[str] = None, engagement: Optional[str] = None,
             db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """People x customers, grouped by function. Two separate measures: tasks (open, overdue, due this week) and effort (hours estimated, logged, left).
    A person's function is the one of the role they hold most often; allocation counts how many customer departments they are named on."""
    today = date.today()
    week = today + timedelta(days=7)
    rs = {r.id: r for r in roles(db)}
    cs = {c.id: c for c in db.scalars(select(Customer).where(Customer.status == "ACTIVE"))}
    if engagement:
        keep = {c.id for c in cs.values() if c.engagement == engagement} | set(db.scalars(select(CustomerDepartment.customer_id).where(CustomerDepartment.engagement == engagement)))
        cs = {k: v for k, v in cs.items() if k in keep}
    if customer_id:
        cs = {k: v for k, v in cs.items() if k == customer_id}
    # allocation: who is named where (dedicated or customer-wide), plus team defaults through the departments they serve
    alloc: dict = {}
    fn_votes: dict = {}
    cds = list(db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id.in_(cs.keys())))) if cs else []
    by_c: dict = {}
    for r in cds:
        by_c.setdefault(r.customer_id, []).append(r)
    for cid in cs:
        for did, slots in resolve(db, cid, by_c.get(cid, [])).items():
            for rid, (uid, src) in slots.items():
                if rid not in rs or not rs[rid].is_active:
                    continue
                alloc.setdefault(uid, {}).setdefault(cid, set()).add(rs[rid].name)
                fn_votes.setdefault(uid, {}).setdefault(rs[rid].function, 0)
                fn_votes[uid][rs[rid].function] += 1
        for a in db.scalars(select(SupportAssignment).where(SupportAssignment.customer_id == cid, SupportAssignment.department_id.is_(None))):
            if a.role_id in rs:
                alloc.setdefault(a.user_id, {}).setdefault(cid, set()).add(rs[a.role_id].name)
                fn_votes.setdefault(a.user_id, {}).setdefault(rs[a.role_id].function, 0)
                fn_votes[a.user_id][rs[a.role_id].function] += 1
    ts = list(db.scalars(select(SupportTask).where(SupportTask.status.in_(TASK_OPEN), SupportTask.customer_id.in_(cs.keys())))) if cs else []
    cells: dict = {}
    for t in ts:
        who = t.assignee_id  # None = waiting in a queue
        if who is None and t.role_id:
            fn = rs[t.role_id].function if t.role_id in rs else "Unassigned"
        else:
            fn = None
        k = (who, fn, t.customer_id)
        o = cells.setdefault(k, {"open": 0, "overdue": 0, "week": 0, "est": 0.0, "logged": 0.0})
        o["open"] += 1
        if t.due_date and t.due_date < today:
            o["overdue"] += 1
        elif t.due_date and t.due_date <= week:
            o["week"] += 1
        o["est"] += t.effort_estimate_h or 0
        o["logged"] += t.effort_logged_h or 0
        if who:
            fn_votes.setdefault(who, {})
    people = _names(db, set(alloc) | {k[0] for k in cells if k[0]})
    rows = []
    for uid, u in people.items():
        votes = fn_votes.get(uid) or {}
        fn = max(votes, key=votes.get) if votes else "Other"
        if function and fn != function:
            continue
        per = {}
        for cid in cs:
            cell = cells.get((uid, None, cid))
            named = sorted(alloc.get(uid, {}).get(cid, []))
            if cell or named:
                per[str(cid)] = {**(cell or {"open": 0, "overdue": 0, "week": 0, "est": 0.0, "logged": 0.0}), "roles": named}
        tot = {k: sum(v[k] for v in per.values()) for k in ("open", "overdue", "week", "est", "logged")}
        rows.append({"person": _person(u), "function": fn, "customers": per, "allocated_to": len(alloc.get(uid, {})), "total": tot})
    for (who, fn, cid), cell in cells.items():  # queues: open tasks nobody has picked yet, one row per function
        if who is None:
            if function and fn != function:
                continue
            row = next((r for r in rows if r["person"] is None and r["function"] == fn), None)
            if row is None:
                row = {"person": None, "function": fn or "Unassigned", "customers": {}, "allocated_to": 0, "total": {"open": 0, "overdue": 0, "week": 0, "est": 0.0, "logged": 0.0}}
                rows.append(row)
            row["customers"][str(cid)] = {**cell, "roles": []}
            for k in ("open", "overdue", "week", "est", "logged"):
                row["total"][k] += cell[k]
    used = {cid for r in rows for cid in r["customers"]}
    rows.sort(key=lambda r: (r["function"], r["person"] is None, (r["person"] or {}).get("name", "")))
    return {"as_of": today.isoformat(), "customers": [{"id": str(c.id), "name": c.name, "code": c.code} for c in sorted(cs.values(), key=lambda c: c.name) if str(c.id) in used],
            "functions": sorted({r.function for r in rs.values() if r.is_active}), "rows": rows}


# ------------------------------------------------------------------------------------------------ proof and completion
ALLOWED_EXT = {".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".ppt", ".pptx", ".txt", ".zip", ".msg", ".eml"}


def _task_for(db: Session, tid: uuid.UUID, user: User, edit: bool) -> SupportTask:
    t = db.get(SupportTask, tid)
    if t is None or not _sees(t, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    if edit and not _can_edit_task(t, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot change this task")
    return t


async def _store(db: Session, t: SupportTask, file: UploadFile, user: User) -> SupportFile:
    name = (file.filename or "file").replace("\\", "/").split("/")[-1].strip()[:200] or "file"
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    if ext not in ALLOWED_EXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"File type '{ext or 'none'}' is not allowed")
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"{name} is larger than {get_settings().max_upload_mb} MB")
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{name} is empty")
    f = SupportFile(task_id=t.id, filename=name, content_type=file.content_type, size_bytes=len(data), storage_name=get_storage().save(data, ext), uploaded_by=user.id)
    db.add(f)
    return f


@router.get("/tasks/{tid}/files")
def task_files(tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = _task_for(db, tid, user, False)
    fs = list(db.scalars(select(SupportFile).where(SupportFile.task_id == t.id).order_by(SupportFile.created_at)))
    names = _names(db, [f.uploaded_by for f in fs])
    return {"items": [{"id": str(f.id), "filename": f.filename, "size_bytes": f.size_bytes, "created_at": f.created_at.isoformat() if f.created_at else None,
                       "by": names[f.uploaded_by].full_name if f.uploaded_by in names else None} for f in fs]}


@router.post("/tasks/{tid}/files", status_code=status.HTTP_201_CREATED)
async def add_task_file(tid: uuid.UUID, file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = _task_for(db, tid, user, True)
    f = await _store(db, t, file, user)
    write_audit(db, user, "attach", "support_task", t.id, after={"filename": f.filename})
    db.commit()
    return {"id": str(f.id), "filename": f.filename, "size_bytes": f.size_bytes}


@router.get("/tasks/{tid}/files/{fid}")
def get_task_file(tid: uuid.UUID, fid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = _task_for(db, tid, user, False)
    f = db.get(SupportFile, fid)
    if f is None or f.task_id != t.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    path = get_storage().path(f.storage_name)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The stored file is missing")
    return FileResponse(path, media_type="application/octet-stream", filename=f.filename, headers={"X-Content-Type-Options": "nosniff"})


@router.delete("/tasks/{tid}/files/{fid}", status_code=status.HTTP_204_NO_CONTENT)
def remove_task_file(tid: uuid.UUID, fid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = _task_for(db, tid, user, True)
    f = db.get(SupportFile, fid)
    if f is None or f.task_id != t.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    if t.status == "done" and db.scalar(select(func.count()).select_from(SupportFile).where(SupportFile.task_id == t.id)) <= 1:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "This is the proof of a completed task. Reopen the task first.")
    write_audit(db, user, "detach", "support_task", t.id, before={"filename": f.filename})
    db.delete(f)
    db.commit()


@router.post("/tasks/{tid}/complete")
async def complete_task(tid: uuid.UUID, files: list[UploadFile] = File(...), remarks: str = Form("", max_length=4000),
                        db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Completing a task takes its proof: at least one file. The actual finish becomes today; the remarks are added to the task's Remarks."""
    t = _task_for(db, tid, user, True)
    if t.status == "done":
        raise HTTPException(status.HTTP_409_CONFLICT, "This task is already completed")
    real = [f for f in files if f.filename]
    if not real:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Attach the proof to complete the task")
    if len(real) > 20:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "At most 20 files at once")
    for f in real:
        await _store(db, t, f, user)
    today = date.today()
    t.status, t.done_on, t.closed_at = "done", today, utcnow()
    if t.actual_start is None:
        t.actual_start = min(today, t.planned_start) if t.planned_start and t.planned_start <= today else today
    note = remarks.strip()
    if note:
        t.remarks = f"{t.remarks}\n{today.isoformat()} {user.full_name}: {note}" if t.remarks else f"{today.isoformat()} {user.full_name}: {note}"
    write_audit(db, user, "complete", "support_task", t.id, after={"files": len(real)})
    db.commit()
    return _out_many(db, [t], user)[0]


# ------------------------------------------------------------------------------------------------ each customer's task table columns
COLUMN_TYPES = ("text", "number", "date", "select")


def _columns(c: Customer) -> dict:
    v = c.support_columns or {}
    return {"columns": list(v.get("columns") or []), "layout": {"labels": dict((v.get("layout") or {}).get("labels") or {}), "hidden": list((v.get("layout") or {}).get("hidden") or [])}}


class ColumnIn(BaseModel):
    key: str = Field("", max_length=40)
    label: str = Field(min_length=1, max_length=60)
    type: str = "text"
    options: Optional[list[str]] = Field(None, max_length=60)


class LayoutIn(BaseModel):
    labels: dict[str, str] = Field(default_factory=dict)
    hidden: list[str] = Field(default_factory=list, max_length=200)


class ColumnsIn(BaseModel):
    columns: list[ColumnIn] = Field(max_length=60)
    layout: Optional[LayoutIn] = None


@router.get("/customers/{cid}/columns")
def get_columns(cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    return _columns(_customer_or_404(db, cid, user))


@router.put("/customers/{cid}/columns")
def put_columns(cid: uuid.UUID, body: ColumnsIn, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """The customer's own task columns (added, renamed, deleted) and the built-in columns it renames or does not use. Applies to everyone."""
    _editor(user)
    c = _customer_or_404(db, cid, user)
    cols, seen = [], set()
    for col in body.columns:
        if col.type not in COLUMN_TYPES:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A column is text, number, date or a list to pick from")
        opts = [o.strip()[:60] for o in (col.options or []) if o.strip()]
        if col.type == "select" and not opts:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Give the choices for {col.label}")
        key = col.key or f"c_{secrets.token_hex(4)}"
        if key in seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two columns have the same key")
        seen.add(key)
        cols.append({"key": key, "label": col.label.strip(), "type": col.type, **({"options": opts} if col.type == "select" else {})})
    cur = _columns(c)
    layout = cur["layout"] if body.layout is None else {"labels": {k: v.strip()[:60] for k, v in body.layout.labels.items() if v.strip()}, "hidden": body.layout.hidden}
    c.support_columns = {"columns": cols, "layout": layout}
    write_audit(db, user, "update", "customer_support_columns", c.id, after={"columns": len(cols)})
    db.commit()
    return _columns(c)


# ------------------------------------------------------------------------------------------------ the support dashboard
TECH_BUGS = ("bug", "performance")
TECH_NEW = ("new_development", "ccr", "product_improvement", "alert_improvement")


@router.get("/dashboard")
def dashboard(customer_id: Optional[uuid.UUID] = None, scope: str = "open", db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """The support dashboard: what is pending with the tech team (by who raised it), new client issues, what waits on the support team,
    and issues by type for the IMPL and Support teams. scope=open counts open issues only; scope=all counts every issue in that table."""
    q = select(SupportTask.issue_type, SupportTask.raised_by, SupportTask.pending_with, SupportTask.assigned_team, SupportTask.status)
    if customer_id:
        q = q.where(SupportTask.customer_id == _customer_or_404(db, customer_id, user).id)
    rows = db.execute(q).all()
    is_open = lambda r: r.status in TASK_OPEN  # noqa: E731
    pend = lambda types, who: sum(1 for r in rows if is_open(r) and r.pending_with == "tech" and r.issue_type in types and (r.raised_by or "impl") == who)  # noqa: E731
    matrix = {team: {k: 0 for k in ISSUE_TYPES} for team in TEAMS}
    for r in rows:
        if r.assigned_team in matrix and r.issue_type in ISSUE_TYPES and (scope == "all" or is_open(r)):
            matrix[r.assigned_team][r.issue_type] += 1
    return {
        "scope": scope,
        "tech_bugs": {"client": pend(TECH_BUGS, "client"), "impl": pend(TECH_BUGS, "impl")},
        "tech_new": {"client": pend(TECH_NEW, "client"), "impl": pend(TECH_NEW, "impl")},
        "client_new": sum(1 for r in rows if r.status == "open" and r.raised_by == "client"),
        "pending_support": sum(1 for r in rows if is_open(r) and r.pending_with == "support"),
        "matrix": matrix,
        "total_open": sum(1 for r in rows if is_open(r)),
    }


# ------------------------------------------------------------------------------------------------ a customer's own hierarchy (Customer Hub): Customer and WFX tabs
def _cust_or_404(db: Session, cid: uuid.UUID) -> Customer:
    c = db.get(Customer, cid)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Customer not found")
    return c


@router.get("/customers/{customer_id}/org/canvas")
def customer_canvas(customer_id: uuid.UUID, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(internal_only)):
    from app.api.project_org import Owner, _side, canvas_out
    c = _cust_or_404(db, customer_id)
    return canvas_out(db, Owner(customer_id=c.id), _side(side), user, _manages(user), {"id": str(c.id), "code": c.code, "name": c.name, "kind": "Customer"})


@router.put("/customers/{customer_id}/org/canvas")
def save_customer_canvas(customer_id: uuid.UUID, body: dict, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(internal_only)):
    from app.api.project_org import CanvasIn, Owner, _side, canvas_save
    c = _cust_or_404(db, customer_id)
    if not _manages(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an admin, a master-data editor or the product team can change a customer's hierarchy")
    canvas_save(db, Owner(customer_id=c.id), _side(side), CanvasIn.model_validate(body), user)
    db.commit()
    return customer_canvas(customer_id, side, db, user)


@router.get("/customers/{customer_id}/org/canvas/versions")
def customer_canvas_versions(customer_id: uuid.UUID, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(internal_only)):
    from app.api.project_org import Owner, _side, versions_list
    return versions_list(db, Owner(customer_id=_cust_or_404(db, customer_id).id), _side(side))


@router.post("/customers/{customer_id}/org/canvas/versions")
def save_customer_canvas_version(customer_id: uuid.UUID, body: dict, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(internal_only)):
    from app.api.project_org import Owner, _side, _snapshot
    c = _cust_or_404(db, customer_id)
    if not _manages(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an admin, a master-data editor or the product team can change a customer's hierarchy")
    v = _snapshot(db, Owner(customer_id=c.id), user, (str(body.get("label") or "")).strip()[:120] or "Saved version", auto=False, side=_side(side))
    db.commit()
    return {"id": str(v.id)}


@router.get("/customers/{customer_id}/org/canvas/versions/{vid}")
def customer_canvas_version(customer_id: uuid.UUID, vid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(internal_only)):
    from app.api.project_org import Owner, version_get
    return version_get(db, Owner(customer_id=_cust_or_404(db, customer_id).id), vid)
