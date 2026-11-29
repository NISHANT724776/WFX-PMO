"""One search box for the whole app: projects, tasks, people and customers, limited to what the signed-in person may open."""
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.deps import accessible_project_ids, get_db, require
from app.models import Customer, Project, User
from app.models.canonical import WorkItem

router = APIRouter()  # /search
LIMIT = 6


def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


@router.get("")
def search(q: str = Query(min_length=2, max_length=80), project_id: Optional[str] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    allowed = accessible_project_ids(db, user)
    pat = _like(q.strip())
    pq = select(Project).where(or_(Project.name.ilike(pat, escape="\\"), Project.code.ilike(pat, escape="\\")))
    tq = select(WorkItem, Project).join(Project, Project.id == WorkItem.project_id).where(WorkItem.title.ilike(pat, escape="\\"), WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None))
    if allowed is not None:
        pq, tq = pq.where(Project.id.in_(allowed)), tq.where(WorkItem.project_id.in_(allowed))
    projects = [{"id": str(p.id), "code": p.code, "name": p.name, "status": p.status} for p in db.scalars(pq.order_by(Project.code).limit(LIMIT))]
    tasks = [{"id": str(w.id), "title": w.title, "project_id": str(p.id), "project": p.code, "kind": w.kind, "status": w.status_raw or w.status_category, "done": w.status_category in ("done", "cancelled")}
             for w, p in db.execute(tq.order_by(WorkItem.status_category.is_(None), Project.code, WorkItem.sort_order).limit(LIMIT + 4)).all()]
    people, customers = [], []
    perms = user.permission_codes
    if "users:read" in perms:
        people = [{"id": str(u.id), "name": u.full_name, "email": u.email, "designation": u.designation} for u in
                  db.scalars(select(User).where(or_(User.full_name.ilike(pat, escape="\\"), User.email.ilike(pat, escape="\\")), User.status == "ACTIVE").limit(LIMIT))]
    if "master:read" in perms and user.account_type != "customer":
        customers = [{"id": str(c.id), "code": c.code, "name": c.name} for c in db.scalars(select(Customer).where(or_(Customer.name.ilike(pat, escape="\\"), Customer.code.ilike(pat, escape="\\"))).limit(LIMIT))]
    return {"q": q, "projects": projects, "tasks": tasks, "people": people, "customers": customers}
