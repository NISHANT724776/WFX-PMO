"""Pending activities register: pending with Customer / WFX / External partner / Internal team."""
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from app.api.plan import (
    HIDE, RevisionIn, _apply_status_generic, create_revision, project_or_404, revisions_out,
)
from app.core.lifecycle import move
from app.core.fields import check_writable, denied_records, field_modes, mask, require_record
from app.core.audit import row_to_dict, write_audit
from app.core.deps import get_db, require
from app.models import Product, Project, User
from app.models.canonical import DateRevision, DependencyItem, WorkItem
from app.modules.planning.delays import assess

router = APIRouter()
PENDING_WITH = "^(customer|wfx|external|internal)$"


def di_or_404(db: Session, pid: uuid.UUID, did: uuid.UUID) -> DependencyItem:
    d = db.get(DependencyItem, did)
    if d is None or d.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pending item not found")
    return d


def di_out(d: DependencyItem, project: Project, as_of: date) -> dict:
    out = {c.key: getattr(d, c.key) for c in inspect(d).mapper.column_attrs if c.key not in HIDE}
    a = assess(None, d.original_target_date, None, d.revised_target_date, d.status_category, None, d.actual_closure_date, as_of, project.delay_grace_days or 0)
    out.update(effective_target_date=a.effective_finish, is_overdue=a.overdue, days_late=a.days_late, slippage_days=a.slippage_days, is_closed=a.closed)
    return jsonable_encoder(out)


@router.get("/{project_id}/pending-items")
def list_pending(
    project_id: uuid.UUID, pending_with: str | None = Query(None, pattern=PENDING_WITH), overdue: bool | None = None,
    open_only: bool = False, product_id: uuid.UUID | None = None, q: str | None = None, as_of: date | None = None,
    page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db), user: User = Depends(require("projects:read")),
):
    project = project_or_404(db, user, project_id)
    as_of = as_of or date.today()
    stmt = select(DependencyItem).where(DependencyItem.project_id == project_id)
    if pending_with:
        stmt = stmt.where(DependencyItem.pending_with == pending_with)
    if product_id:
        stmt = stmt.where(DependencyItem.product_id == product_id)
    if q:
        stmt = stmt.where(DependencyItem.description.ilike(f"%{q}%"))
    hidden_ids = denied_records(user, "pending_item", project.id, project.customer_id)
    items = [di_out(d, project, as_of) for d in db.scalars(stmt.order_by(DependencyItem.sort_order, DependencyItem.id)) if str(d.id) not in hidden_ids]
    if overdue is not None:
        items = [i for i in items if i["is_overdue"] == overdue]
    if open_only:
        items = [i for i in items if not i["is_closed"]]
    modes = _modes(user, project)
    if "hidden" in modes.values():
        items = [mask(i, modes) for i in items]
    total = len(items)
    return {"items": items[(page - 1) * size : page * size], "total": total, "page": page, "size": size, "as_of": as_of.isoformat()}


@router.get("/{project_id}/pending-summary")
def pending_summary(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project = project_or_404(db, user, project_id)
    as_of = as_of or date.today()
    out: dict = {k: {"open": 0, "overdue": 0, "closed": 0} for k in ("customer", "wfx", "external", "internal")}
    for d in db.scalars(select(DependencyItem).where(DependencyItem.project_id == project_id)):
        i = di_out(d, project, as_of)
        b = out[d.pending_with]
        if i["is_closed"]:
            b["closed"] += 1
        else:
            b["open"] += 1
            b["overdue"] += 1 if i["is_overdue"] else 0
    return {"as_of": as_of.isoformat(), "by_owner": out}


@router.get("/{project_id}/pending-items/{did}")
def get_pending(project_id: uuid.UUID, did: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project = project_or_404(db, user, project_id)
    d = di_or_404(db, project_id, did)
    require_record(user, "pending_item", did, "view", project.id, project.customer_id)
    out = di_out(d, project, as_of or date.today())
    out["revisions"] = revisions_out(db, "dependency_item", did)
    return mask(out, _modes(user, project))


class PendingCreate(BaseModel):
    pending_with: str = Field(pattern=PENDING_WITH)
    description: str = Field(min_length=1, max_length=2000)
    owner_name: Optional[str] = Field(None, max_length=200)
    category: Optional[str] = Field(None, max_length=200)
    product_id: Optional[uuid.UUID] = None
    original_target_date: Optional[date] = None
    remarks: Optional[str] = None
    linked_work_item_id: Optional[uuid.UUID] = None
    status: str = "not_started"


class PendingPatch(BaseModel):
    """original_target_date is the baseline and is only changed through a date revision."""

    pending_with: Optional[str] = Field(None, pattern=PENDING_WITH)
    description: Optional[str] = Field(None, min_length=1, max_length=2000)
    owner_name: Optional[str] = Field(None, max_length=200)
    category: Optional[str] = Field(None, max_length=200)
    product_id: Optional[uuid.UUID] = None
    actual_closure_date: Optional[date] = None
    remarks: Optional[str] = None
    linked_work_item_id: Optional[uuid.UUID] = None
    status: Optional[str] = None
    model_config = {"extra": "forbid"}


def _check(db: Session, project: Project, data: dict) -> None:
    if data.get("product_id") and db.get(Product, data["product_id"]) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown product")
    if data.get("linked_work_item_id"):
        w = db.get(WorkItem, data["linked_work_item_id"])
        if w is None or w.project_id != project.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Linked task does not belong to this project")


@router.post("/{project_id}/pending-items", status_code=status.HTTP_201_CREATED)
def create_pending(project_id: uuid.UUID, body: PendingCreate, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    data = body.model_dump()
    check_writable({k: v for k, v in data.items() if v not in (None, "")}, _modes(user, project))
    _check(db, project, data)
    code = data.pop("status")
    last = max((d.sort_order for d in db.scalars(select(DependencyItem).where(DependencyItem.project_id == project_id))), default=0)
    d = DependencyItem(project_id=project_id, match_key="", sort_order=last + 1, **data)
    _apply_status_generic(db, d, "dependency", code)
    db.add(d)
    db.flush()
    write_audit(db, user, "create", "dependency_item", d.id, after=row_to_dict(d))
    db.commit()
    return mask(di_out(d, project, date.today()), _modes(user, project))


@router.patch("/{project_id}/pending-items/{did}")
def patch_pending(project_id: uuid.UUID, did: uuid.UUID, body: PendingPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    d = di_or_404(db, project_id, did)
    require_record(user, "pending_item", did, "edit", project.id, project.customer_id)
    data = body.model_dump(exclude_unset=True)
    check_writable(data, _modes(user, project))
    _check(db, project, data)
    before = row_to_dict(d)
    code = data.pop("status", None)
    was_done = d.status_category == "done"
    for k, v in data.items():
        setattr(d, k, v)
    if code:
        _apply_status_generic(db, d, "dependency", code)
    sync_closure(db, d, bool(code), "actual_closure_date" in data, was_done)
    write_audit(db, user, "update", "dependency_item", d.id, before=before, after=row_to_dict(d))
    db.commit()
    return mask(di_out(d, project, date.today()), _modes(user, project))


@router.delete("/{project_id}/pending-items/{did}", status_code=status.HTTP_204_NO_CONTENT)
def delete_pending(project_id: uuid.UUID, did: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    d = di_or_404(db, project_id, did)
    require_record(user, "pending_item", did, "delete", project.id, project.customer_id)
    move(db, user, "dependency_item", d, "delete")
    db.commit()


@router.post("/{project_id}/pending-items/{did}/revisions", status_code=status.HTTP_201_CREATED)
def add_pending_revision(project_id: uuid.UUID, did: uuid.UUID, body: RevisionIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project = project_or_404(db, user, project_id)
    d = di_or_404(db, project_id, did)
    body.field = "target_date"
    create_revision(db, user, project, "dependency_item", d, body)
    db.commit()
    return revisions_out(db, "dependency_item", did)


def _status_code(db: Session, category: str) -> str | None:
    from app.models import StatusConfig

    sc = db.scalar(select(StatusConfig).where(StatusConfig.entity_type == "dependency", StatusConfig.category == category).order_by(StatusConfig.sort_order).limit(1))
    return sc.code if sc else None


def sync_closure(db: Session, d: DependencyItem, changed_status: bool, closure_sent: bool, was_done: bool) -> None:
    """Closed and the closure date go together: Done fills the closure date (today) when empty, reopening clears it,
    and typing a closure date marks the item Done."""
    if changed_status:
        if d.status_category == "done":
            d.actual_closure_date = d.actual_closure_date or date.today()
        elif was_done and not closure_sent:
            d.actual_closure_date = None
    elif closure_sent:
        if d.actual_closure_date and d.status_category != "done" and (code := _status_code(db, "done")):
            _apply_status_generic(db, d, "dependency", code)
        elif not d.actual_closure_date and d.status_category == "done" and (code := _status_code(db, "in_progress") or _status_code(db, "not_started")):
            _apply_status_generic(db, d, "dependency", code)
    if d.actual_closure_date and d.actual_closure_date > date.today():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The closure date is in the future")


class GridAction(BaseModel):
    """What the Pending grid can do to one or many rows at once."""

    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    action: str = Field(pattern="^(close|reopen|status|update)$")
    closure_date: Optional[date] = None
    status: Optional[str] = None
    note: Optional[str] = Field(None, max_length=2000)
    pending_with: Optional[str] = Field(None, pattern=PENDING_WITH)
    owner_name: Optional[str] = Field(None, max_length=200)
    category: Optional[str] = Field(None, max_length=200)


@router.post("/{project_id}/pending-items/actions")
def grid_action(project_id: uuid.UUID, body: GridAction, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Close, reopen, set the status, or set pending with / owner / group on the rows picked in the grid. All or nothing."""
    project = project_or_404(db, user, project_id)
    modes = _modes(user, project)
    items = [di_or_404(db, project_id, i) for i in dict.fromkeys(body.ids)]
    for d in items:
        require_record(user, "pending_item", d.id, "edit", project.id, project.customer_id)
    stamp = date.today().strftime("%d %b")
    done = 0
    for d in items:
        before = row_to_dict(d)
        was_done = d.status_category == "done"
        if body.action == "close":
            if was_done and d.actual_closure_date:
                continue
            code = _status_code(db, "done")
            if not code:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "No Done status is set up for pending items")
            d.actual_closure_date = body.closure_date or date.today()
            _apply_status_generic(db, d, "dependency", code)
            sync_closure(db, d, False, True, was_done)
        elif body.action == "reopen":
            if not was_done and not d.actual_closure_date:
                continue
            code = _status_code(db, "in_progress") or _status_code(db, "not_started")
            d.actual_closure_date = None
            if code:
                _apply_status_generic(db, d, "dependency", code)
        elif body.action == "status":
            if not body.status:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pick a status")
            _apply_status_generic(db, d, "dependency", body.status)
            sync_closure(db, d, True, False, was_done)
        else:
            data = {k: v for k, v in (("pending_with", body.pending_with), ("owner_name", body.owner_name), ("category", body.category)) if v is not None}
            if not data and not (body.note or "").strip():
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Nothing to change")
            check_writable(data, modes)
            for k, v in data.items():
                setattr(d, k, v.strip() or None if k != "pending_with" else v)
        if (body.note or "").strip():  # a note goes on the item's remarks, dated, so the history reads in order
            d.remarks = (f"{d.remarks}\n" if d.remarks else "") + f"[{stamp}] {body.note.strip()}"
        write_audit(db, user, "update", "dependency_item", d.id, before=before, after=row_to_dict(d))
        done += 1
    db.commit()
    return {"done": done, "skipped": len(items) - done}


def _modes(user, project):
    return field_modes(user, "pending_item", project.id, project.customer_id)
