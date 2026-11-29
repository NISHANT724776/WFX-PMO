"""The project register: risks, issues, decisions and assumptions that people write and own."""
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import row_to_dict, write_audit
from app.core.deps import get_db, require
from app.models import RegisterItem, User
from app.models.canonical import WorkItem

router = APIRouter()  # /projects/{project_id}/register

STATUSES = {"risk": ["open", "mitigating", "closed"], "issue": ["open", "in_progress", "resolved"], "decision": ["proposed", "decided", "superseded"], "assumption": ["open", "confirmed", "invalid"]}
OPEN = {"open", "mitigating", "in_progress", "proposed"}
LEVEL = {"low": 1, "medium": 2, "high": 3}


class ItemIn(BaseModel):
    kind: str
    title: str = Field(min_length=2, max_length=300)
    description: Optional[str] = Field(None, max_length=4000)
    status: Optional[str] = None
    impact: Optional[str] = None
    likelihood: Optional[str] = None
    owner_user_id: Optional[uuid.UUID] = None
    due_date: Optional[date] = None
    response: Optional[str] = Field(None, max_length=4000)
    work_item_id: Optional[uuid.UUID] = None


class ItemPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=2, max_length=300)
    description: Optional[str] = Field(None, max_length=4000)
    status: Optional[str] = None
    impact: Optional[str] = None
    likelihood: Optional[str] = None
    owner_user_id: Optional[uuid.UUID] = None
    due_date: Optional[date] = None
    response: Optional[str] = Field(None, max_length=4000)
    work_item_id: Optional[uuid.UUID] = None


def _bad(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


def _check(db: Session, project_id: uuid.UUID, kind: str, data: dict) -> None:
    if kind not in STATUSES:
        raise _bad("kind must be risk, issue, decision or assumption")
    if data.get("status") and data["status"] not in STATUSES[kind]:
        raise _bad(f"A {kind} can be: {', '.join(STATUSES[kind])}")
    for k in ("impact", "likelihood"):
        if data.get(k) and data[k] not in LEVEL:
            raise _bad(f"{k} must be low, medium or high")
    if data.get("owner_user_id"):
        u = db.get(User, data["owner_user_id"])
        if u is None or u.status != "ACTIVE":
            raise _bad("The owner must be an active user")
    if data.get("work_item_id"):
        w = db.get(WorkItem, data["work_item_id"])
        if w is None or w.project_id != project_id:
            raise _bad("The linked task is not on this project")


def _out(db: Session, r: RegisterItem, today: date, names: dict, tasks: dict) -> dict:
    score = LEVEL.get(r.impact or "", 0) * (LEVEL.get(r.likelihood or "", 0) or (2 if r.kind == "risk" else 1)) if r.impact else 0
    return {"id": str(r.id), "kind": r.kind, "title": r.title, "description": r.description, "status": r.status, "impact": r.impact, "likelihood": r.likelihood, "score": score,
            "owner_user_id": str(r.owner_user_id) if r.owner_user_id else None, "owner_name": names.get(r.owner_user_id), "due_date": r.due_date.isoformat() if r.due_date else None,
            "overdue": bool(r.due_date and r.due_date < today and r.status in OPEN), "response": r.response, "work_item_id": str(r.work_item_id) if r.work_item_id else None,
            "task_title": tasks.get(r.work_item_id), "created_at": r.created_at.isoformat() if r.created_at else None, "updated_at": r.updated_at.isoformat() if r.updated_at else None}


def _lookups(db: Session, rows: list[RegisterItem]) -> tuple[dict, dict]:
    uids = {r.owner_user_id for r in rows if r.owner_user_id}
    wids = {r.work_item_id for r in rows if r.work_item_id}
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(uids)))} if uids else {}
    tasks = {w.id: w.title for w in db.scalars(select(WorkItem).where(WorkItem.id.in_(wids)))} if wids else {}
    return names, tasks


def _tell_owner(db: Session, actor: User, project_id: uuid.UUID, r: RegisterItem) -> None:
    if not r.owner_user_id or r.owner_user_id == actor.id:
        return
    from app.core.escalation import notify

    owner = db.get(User, r.owner_user_id)
    if owner is not None:
        notify(db, owner, "register", f"You now own a {r.kind}: {r.title}", f"{actor.full_name or actor.email} made you the owner.", f"/projects/{project_id}?tab=Register", project_id)


@router.get("/{project_id}/register")
def list_items(project_id: uuid.UUID, kind: Optional[str] = None, status_: Optional[str] = Query(None, alias="status"), mine: bool = False, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    q = select(RegisterItem).where(RegisterItem.project_id == project_id)
    if kind:
        q = q.where(RegisterItem.kind == kind)
    if status_:
        q = q.where(RegisterItem.status == status_)
    if mine:
        q = q.where(RegisterItem.owner_user_id == user.id)
    rows = db.scalars(q).all()
    names, tasks = _lookups(db, rows)
    today = date.today()
    items = [_out(db, r, today, names, tasks) for r in rows]
    items.sort(key=lambda i: (i["status"] not in OPEN, -i["score"], i["due_date"] or "9999-12-31", i["title"].lower()))
    counts = {k: sum(1 for i in items if i["kind"] == k and i["status"] in OPEN) for k in STATUSES}
    return {"items": items, "open_counts": counts, "statuses": STATUSES}


@router.post("/{project_id}/register", status_code=status.HTTP_201_CREATED)
def create_item(project_id: uuid.UUID, body: ItemIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    data = body.model_dump()
    _check(db, project_id, body.kind, data)
    data["status"] = data["status"] or STATUSES[body.kind][0]
    r = RegisterItem(project_id=project_id, created_by=user.id, **data)
    db.add(r)
    db.flush()
    write_audit(db, user, "create", "register_item", r.id, after=row_to_dict(r))
    _tell_owner(db, user, project_id, r)
    db.commit()
    names, tasks = _lookups(db, [r])
    return _out(db, r, date.today(), names, tasks)


@router.patch("/{project_id}/register/{rid}")
def update_item(project_id: uuid.UUID, rid: uuid.UUID, body: ItemPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    r = db.get(RegisterItem, rid)
    if r is None or r.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    data = body.model_dump(exclude_unset=True)
    _check(db, project_id, r.kind, data)
    before, old_owner = row_to_dict(r), r.owner_user_id
    for k, v in data.items():
        setattr(r, k, v)
    write_audit(db, user, "update", "register_item", r.id, before=before, after=row_to_dict(r))
    if r.owner_user_id != old_owner:
        _tell_owner(db, user, project_id, r)
    db.commit()
    names, tasks = _lookups(db, [r])
    return _out(db, r, date.today(), names, tasks)


@router.delete("/{project_id}/register/{rid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_item(project_id: uuid.UUID, rid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    r = db.get(RegisterItem, rid)
    if r is None or r.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    write_audit(db, user, "delete", "register_item", r.id, before=row_to_dict(r))
    db.delete(r)
    db.commit()
