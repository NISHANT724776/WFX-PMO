"""Project setup and approval: what an Excel upload left to decide, in one place for one project.
Draft masters and people are approved or mapped onto existing ones; the owner and team are chosen; people are put on tasks in groups."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.deps import get_db, require
from app.models import (
    Customer, Department, HierarchyTeam, HierarchyTeamMember, Location, Product, Project, ProjectDepartment, ProjectLocation, ProjectPhase, ProjectProduct, ProjectSite, User,
    WorkItemPerson,
)
from app.models.canonical import WorkItem

router = APIRouter()
OPEN = or_(WorkItem.status_category.is_(None), WorkItem.status_category.notin_(["done", "cancelled"]))


_NOISE = {"pvt", "ltd", "limited", "private", "inc", "llp", "co", "the", "and"}


def _norm(text: str) -> str:
    import re

    return "".join(w for w in re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).split() if w not in _NOISE)


def _suggest(name: str, code: str, pool: list[dict]) -> dict | None:
    """The existing record that looks most like a draft: same words ignoring case and punctuation, one name inside the other, or a close spelling."""
    from difflib import SequenceMatcher

    a = [_norm(name), _norm(code)]
    best, score = None, 0.0
    for c in pool:
        b = [_norm(c["name"]), _norm(c["code"])]
        s = 0.0
        for x in a:
            for y in b:
                if not x or not y:
                    continue
                r = SequenceMatcher(None, x, y).ratio()
                if x == y:
                    r = 1.0
                elif (x in y or y in x) and min(len(x), len(y)) >= 3:
                    r = max(r, 0.85)
                s = max(s, r)
        if s > score:
            best, score = c, s
    return {**best, "score": round(score, 2)} if best and score >= 0.72 else None


def _fake(email: str | None) -> bool:
    return not email or any(x in email for x in ("@replace-me.example", "@placeholder.invalid", "needs-email"))


@router.get("/{project_id}/setup")
def setup(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    live = [WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None)]
    prod_ids = set(db.scalars(select(ProjectProduct.product_id).where(ProjectProduct.project_id == project_id))) | {x for x in db.scalars(select(WorkItem.product_id).where(*live)) if x}
    loc_ids = set(db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == project_id))) | set(db.scalars(select(ProjectSite.location_id).where(ProjectSite.project_id == project_id)))
    dep_ids = set(db.scalars(select(ProjectDepartment.department_id).where(ProjectDepartment.project_id == project_id)))
    pick = lambda model, ids: [{"id": str(o.id), "code": o.code, "name": o.name} for o in db.scalars(select(model).where(model.id.in_(ids), model.status == "DRAFT").order_by(model.name))] if ids else []  # noqa: E731
    cust = db.get(Customer, p.customer_id)
    pools = {k: [{"id": str(o.id), "code": o.code, "name": o.name} for o in db.scalars(select(m).where(m.status == "ACTIVE"))] for k, m in (("customers", Customer), ("products", Product), ("locations", Location), ("departments", Department))}
    pools["people"] = [{"id": str(u.id), "code": u.email, "name": u.full_name} for u in db.scalars(select(User).where(User.status == "ACTIVE"))]
    masters = {"customers": [{"id": str(cust.id), "code": cust.code, "name": cust.name}] if cust and cust.status == "DRAFT" else [], "products": pick(Product, prod_ids),
               "locations": pick(Location, loc_ids), "departments": pick(Department, dep_ids)}
    for k, items in masters.items():
        for it in items:
            it["suggest"] = _suggest(it["name"], it["code"], pools[k])
    wi_ids = list(db.scalars(select(WorkItem.id).where(*live)))
    people_ids = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id.in_(wi_ids)))) if wi_ids else set()
    if p.manager_id:
        people_ids.add(p.manager_id)
    if p.team_id:
        people_ids |= set(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.team_id == p.team_id)))
    people = [{"id": str(u.id), "name": u.full_name, "email": u.email, "account_type": u.account_type, "designation": u.designation, "needs_email": _fake(u.email),
               "tasks": db.scalar(select(func.count()).select_from(WorkItemPerson).where(WorkItemPerson.user_id == u.id, WorkItemPerson.work_item_id.in_(wi_ids))) or 0}
              for u in db.scalars(select(User).where(User.id.in_(people_ids), User.status == "PENDING").order_by(User.full_name))] if people_ids else []
    has = set(db.scalars(select(WorkItemPerson.work_item_id).where(WorkItemPerson.work_item_id.in_(wi_ids), WorkItemPerson.kind == "responsible"))) if wi_ids else set()
    tasks = list(db.scalars(select(WorkItem).where(*live, WorkItem.kind == "task", OPEN)))
    unassigned = [w for w in tasks if w.responsible_user_id is None and w.id not in has]
    phases = {ph.id: ph.name for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id).order_by(ProjectPhase.sort_order))}
    groups = []
    for pid, name in phases.items():
        mine = [w for w in tasks if w.phase_id == pid]
        if mine:
            groups.append({"phase_id": str(pid), "name": name, "open": len(mine), "unassigned": sum(1 for w in mine if w in unassigned)})
    loose = [w for w in tasks if w.phase_id not in phases]
    if loose:
        groups.append({"phase_id": None, "name": "No milestone", "open": len(loose), "unassigned": sum(1 for w in loose if w in unassigned)})
    for pr in people:
        pr["suggest"] = _suggest(pr["name"], "", pools["people"])
    owner = db.get(User, p.manager_id) if p.manager_id else None
    team = db.get(HierarchyTeam, p.team_id) if p.team_id else None
    return {"project": {"id": str(p.id), "code": p.code, "name": p.name}, "masters": masters, "people": people,
            "owner": {"id": str(owner.id), "name": owner.full_name} if owner else None, "team": {"id": str(team.id), "name": team.name} if team else None,
            "customer": {"id": str(cust.id), "name": cust.name, "email": cust.contact_email, "email_missing": _fake(cust.contact_email)} if cust else None,
            "tasks": {"open": len(tasks), "unassigned": len(unassigned), "groups": groups}}


class AssignIn(BaseModel):
    phase_id: Optional[uuid.UUID] = None
    all_milestones: bool = False
    responsible_user_id: Optional[uuid.UUID] = None
    notification_user_ids: list[uuid.UUID] = []


@router.post("/{project_id}/setup/assign")
def assign(project_id: uuid.UUID, body: AssignIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Puts a Responsible person on the open tasks that have none, and adds Notification users to the open tasks, for one milestone or for all of them."""
    from app.api.hierarchy import check_assignable, check_on_team
    from app.api.plan import set_people
    from app.core.audit import write_audit
    from app.core.escalation import notify

    p = project_or_404(db, user, project_id)
    if not body.responsible_user_id and not body.notification_user_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a Responsible person, Notification users, or both")
    ids = ([body.responsible_user_id] if body.responsible_user_id else []) + list(body.notification_user_ids)
    check_on_team(db, p, ids)
    check_assignable(db, p, user, ids)
    stmt = select(WorkItem).where(WorkItem.project_id == project_id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None), WorkItem.kind == "task", OPEN)
    if not body.all_milestones:
        stmt = stmt.where(WorkItem.phase_id == body.phase_id) if body.phase_id else stmt.where(WorkItem.phase_id.is_(None))
    rows = list(db.scalars(stmt))
    has = set(db.scalars(select(WorkItemPerson.work_item_id).where(WorkItemPerson.work_item_id.in_([w.id for w in rows]), WorkItemPerson.kind == "responsible"))) if rows else set()
    n_resp = n_note = 0
    for w in rows:
        if body.responsible_user_id and w.responsible_user_id is None and w.id not in has:
            set_people(db, w, "responsible", [body.responsible_user_id])
            n_resp += 1
        if body.notification_user_ids:
            cur = list(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "notification").order_by(WorkItemPerson.position)))
            merged = list(dict.fromkeys([*cur, *body.notification_user_ids]))
            if merged != cur:
                set_people(db, w, "notification", merged)
                n_note += 1
    if n_resp and body.responsible_user_id and body.responsible_user_id != user.id:
        target = db.get(User, body.responsible_user_id)
        if target is not None:
            notify(db, target, "assignment", f"{n_resp} task{'s' if n_resp != 1 else ''} assigned to you in {p.code}", f"{user.full_name} made you responsible for {n_resp} task(s).", "/my-tasks", p.id)
    write_audit(db, user, "update", "project", p.id, after={"setup_assign": {"responsible": n_resp, "notification": n_note}})
    db.commit()
    return {"responsible_set": n_resp, "notification_added": n_note}


class CustomerEmailIn(BaseModel):
    email: str


@router.post("/{project_id}/setup/customer-email")
def customer_email(project_id: uuid.UUID, body: CustomerEmailIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    import re

    p = project_or_404(db, user, project_id)
    if "master:write" not in user.permission_codes and not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: master:write")
    e = body.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", e) or _fake(e):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Enter the customer's real contact e-mail address")
    c = db.get(Customer, p.customer_id)
    c.contact_email = e
    db.commit()
    return {"email": e}
