"""Approvals on a task: ask a person to approve, they decide with a note, both sides are told."""
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import write_audit
from app.core.deps import accessible_project_ids, current_user, get_db, require
from app.models import Project, TaskApproval, User
from app.models.canonical import WorkItem

router = APIRouter()  # /projects/{project_id}/approvals
mine = APIRouter()  # /my/approvals


class RequestIn(BaseModel):
    work_item_id: uuid.UUID
    approver_user_id: uuid.UUID
    note: Optional[str] = Field(None, max_length=1000)


class DecideIn(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")
    note: Optional[str] = Field(None, max_length=1000)


def _bad(code: int, msg: str) -> HTTPException:
    return HTTPException(code, msg)


def _out(a: TaskApproval, names: dict, w: WorkItem | None = None, p: Project | None = None) -> dict:
    d = {"id": str(a.id), "work_item_id": str(a.work_item_id), "status": a.status, "request_note": a.request_note, "decision_note": a.decision_note,
         "requested_by": names.get(a.requested_by), "approver": names.get(a.approver_user_id), "approver_user_id": str(a.approver_user_id),
         "created_at": a.created_at.replace(tzinfo=a.created_at.tzinfo or timezone.utc).isoformat() if a.created_at else None,
         "decided_at": a.decided_at.replace(tzinfo=a.decided_at.tzinfo or timezone.utc).isoformat() if a.decided_at else None}
    if w is not None:
        d["task_title"] = w.title
    if p is not None:
        d["project"] = {"id": str(p.id), "code": p.code, "name": p.name}
    return d


def _names(db: Session, rows: list[TaskApproval]) -> dict:
    ids = {x for a in rows for x in (a.requested_by, a.approver_user_id) if x}
    return {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}


def _link(a: TaskApproval) -> str:
    return f"/projects/{a.project_id}?tab=Plan&task={a.work_item_id}"


@router.get("/{project_id}/approvals")
def list_for_project(project_id: uuid.UUID, work_item_id: Optional[uuid.UUID] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    q = select(TaskApproval).where(TaskApproval.project_id == project_id)
    if work_item_id:
        q = q.where(TaskApproval.work_item_id == work_item_id)
    rows = db.scalars(q.order_by(TaskApproval.created_at.desc())).all()
    names = _names(db, rows)
    return {"items": [_out(a, names) for a in rows]}


@router.post("/{project_id}/approvals", status_code=status.HTTP_201_CREATED)
def request_approval(project_id: uuid.UUID, body: RequestIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    from app.core.escalation import notify

    project = project_or_404(db, user, project_id)
    w = db.get(WorkItem, body.work_item_id)
    if w is None or w.project_id != project_id:
        raise _bad(status.HTTP_422_UNPROCESSABLE_ENTITY, "That task is not on this project")
    approver = db.get(User, body.approver_user_id)
    allowed = accessible_project_ids(db, approver) if approver is not None else set()
    if approver is None or approver.status != "ACTIVE" or (allowed is not None and project_id not in allowed):
        raise _bad(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose an active person who can open this project")
    if approver.id == user.id:
        raise _bad(status.HTTP_422_UNPROCESSABLE_ENTITY, "Ask someone else to approve it")
    if db.scalar(select(TaskApproval.id).where(TaskApproval.work_item_id == w.id, TaskApproval.approver_user_id == approver.id, TaskApproval.status == "pending")):
        raise _bad(status.HTTP_409_CONFLICT, f"{approver.full_name} has already been asked and has not answered")
    a = TaskApproval(project_id=project_id, work_item_id=w.id, requested_by=user.id, approver_user_id=approver.id, request_note=(body.note or "").strip() or None)
    db.add(a)
    db.flush()
    write_audit(db, user, "approval_request", "work_item", w.id, after={"approver": approver.full_name, "note": a.request_note})
    notify(db, approver, "approval", f"{user.full_name or user.email} asks you to approve: {w.title}", (a.request_note or "Please open the task and approve or reject it."), _link(a), project_id, w.id)
    db.commit()
    return _out(a, _names(db, [a]), w, project)


@router.post("/{project_id}/approvals/{aid}/decide")
def decide(project_id: uuid.UUID, aid: uuid.UUID, body: DecideIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Only the person asked can decide. A rejection needs a reason."""
    from app.core.escalation import notify

    project_or_404(db, user, project_id)
    a = db.get(TaskApproval, aid)
    if a is None or a.project_id != project_id:
        raise _bad(status.HTTP_404_NOT_FOUND, "Approval not found")
    if a.approver_user_id != user.id:
        raise _bad(status.HTTP_403_FORBIDDEN, "Only the person who was asked can decide")
    if a.status != "pending":
        raise _bad(status.HTTP_409_CONFLICT, f"This was already {a.status}")
    note = (body.note or "").strip()
    if body.decision == "rejected" and len(note) < 3:
        raise _bad(status.HTTP_422_UNPROCESSABLE_ENTITY, "Say why you are rejecting it")
    a.status, a.decision_note, a.decided_at = body.decision, note or None, datetime.now(timezone.utc)
    w = db.get(WorkItem, a.work_item_id)
    write_audit(db, user, f"approval_{body.decision}", "work_item", a.work_item_id, after={"note": note})
    asker = db.get(User, a.requested_by) if a.requested_by else None
    if asker is not None and asker.id != user.id:
        notify(db, asker, "approval", f"{user.full_name or user.email} {body.decision} {w.title if w else 'your task'}", note or "No comment.", _link(a), project_id, a.work_item_id)
    db.commit()
    return _out(a, _names(db, [a]), w)


@router.post("/{project_id}/approvals/{aid}/cancel")
def cancel(project_id: uuid.UUID, aid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    a = db.get(TaskApproval, aid)
    if a is None or a.project_id != project_id:
        raise _bad(status.HTTP_404_NOT_FOUND, "Approval not found")
    if a.status != "pending":
        raise _bad(status.HTTP_409_CONFLICT, f"This was already {a.status}")
    a.status, a.decided_at = "cancelled", datetime.now(timezone.utc)
    write_audit(db, user, "approval_cancelled", "work_item", a.work_item_id)
    db.commit()
    return _out(a, _names(db, [a]))


@mine.get("/approvals")
def my_approvals(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Waiting for my decision, and what I asked others to decide, across every project I can open."""
    allowed = accessible_project_ids(db, user)

    def fetch(cond):
        q = select(TaskApproval, WorkItem, Project).join(WorkItem, WorkItem.id == TaskApproval.work_item_id).join(Project, Project.id == TaskApproval.project_id).where(TaskApproval.status == "pending", cond)
        if allowed is not None:
            q = q.where(TaskApproval.project_id.in_(allowed))
        return db.execute(q.order_by(TaskApproval.created_at)).all()

    to_me, from_me = fetch(TaskApproval.approver_user_id == user.id), fetch(TaskApproval.requested_by == user.id)
    names = _names(db, [a for a, _, _ in to_me + from_me])
    return {"waiting_for_me": [_out(a, names, w, p) for a, w, p in to_me], "asked_by_me": [_out(a, names, w, p) for a, w, p in from_me]}
