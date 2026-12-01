"""The Views master: saved column sets for the plan's task view and for a task's detailed view.

Who configures what: the plan view is for the higher levels (Admin, PMO, Project Manager). The detailed view can be configured by anyone who works on tasks.
Every column in a view says whether it is shown and whether it must be filled in."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.models import Project, User, ViewDef

router = APIRouter()  # /views
project_router = APIRouter()  # /projects/{project_id}/plan-view

# the columns of the plan's task view, in their usual order (these are what the plan grid draws)
PLAN_COLUMNS = ["Product", "Owner", "Responsible", "Notification user", "Location", "Mode", "Planned", "Revised", "Actual", "Status", "Remarks", "Attachments", "Assigned"]
LOCKED: set[str] = set()  # the task name and the row controls are always there; every column listed here can be hidden or required
TYPES = {"text", "longtext", "date", "number", "select", "person"}
HIGHER_ROLES = {"super_admin", "pmo", "project_manager"}


def is_higher(user: User) -> bool:
    """Admin, PMO or Project Manager: the people who set up the plan view."""
    return user.is_admin or (user.account_type == "internal" and user.role.code in HIGHER_ROLES)


def _may_configure(user: User, kind: str) -> bool:
    if user.account_type == "customer":
        return False
    return is_higher(user) if kind == "plan" else True


class ColIn(BaseModel):
    key: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_ ]+$")
    label: str = Field(min_length=1, max_length=80)
    type: str = "text"
    options: Optional[list[str]] = Field(None, max_length=40)
    visible: bool = True
    required: bool = False
    done_date: Optional[bool] = None


class ViewIn(BaseModel):
    kind: str = Field(pattern=r"^(plan|detail)$")
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    columns: list[ColIn] = Field(min_length=1, max_length=40)
    is_default: bool = False


def _out(v: ViewDef, db: Session | None = None) -> dict:
    n = db.scalar(select(func.count()).select_from(Project).where(Project.plan_view_id == v.id)) if db is not None and v.kind == "plan" else None
    return {"id": str(v.id), "kind": v.kind, "name": v.name, "description": v.description, "columns": v.columns or [], "is_default": v.is_default, "created_by": str(v.created_by) if v.created_by else None, "project_count": n,
            "owner_name": (u.full_name if (u := db.get(User, v.created_by)) else None) if db is not None and v.created_by and v.name.endswith("· my view") else None}


def _clean(body: ViewIn) -> list[dict]:
    keys = [c.key for c in body.columns]
    if len(set(keys)) != len(keys):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Column keys must be unique")
    out = []
    for c in body.columns:
        if body.kind == "plan":
            if c.key not in PLAN_COLUMNS:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{c.key}' is not a plan column")
            out.append({"key": c.key, "label": c.key, "type": "text", "visible": c.visible, "required": c.required and c.visible})
        else:
            if c.type not in TYPES:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown column type '{c.type}'")
            out.append({"key": c.key.strip(), "label": c.label.strip(), "type": c.type, **({"options": [o.strip() for o in c.options if o.strip()]} if c.type == "select" and c.options else {}),
                        "visible": c.visible, "required": c.required, **({"done_date": True} if c.done_date and c.type == "date" else {})})
    if body.kind == "plan" and not any(c["visible"] for c in out):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "At least one column must be shown")
    return out


def _one_default(db: Session, v: ViewDef) -> None:
    if v.is_default:
        db.execute(update(ViewDef).where(ViewDef.kind == v.kind, ViewDef.id != v.id).values(is_default=False))


def _name_free(db: Session, kind: str, name: str, ignore: uuid.UUID | None = None) -> None:
    q = select(ViewDef.id).where(ViewDef.kind == kind, func.lower(ViewDef.name) == name.strip().lower())
    if ignore:
        q = q.where(ViewDef.id != ignore)
    if db.scalar(q):
        raise HTTPException(status.HTTP_409_CONFLICT, "A view with this name already exists")


@router.get("")
def list_views(kind: Optional[str] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    q = select(ViewDef).order_by(ViewDef.kind, func.lower(ViewDef.name))
    if kind:
        q = q.where(ViewDef.kind == kind)
    return {"items": [_out(v, db) for v in db.scalars(q)], "plan_columns": PLAN_COLUMNS, "can_plan": _may_configure(user, "plan"), "can_detail": _may_configure(user, "detail")}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_view(body: ViewIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    if not _may_configure(user, body.kind):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only Admin, PMO or a Project Manager can set up the plan view" if body.kind == "plan" else "You cannot set up views")
    _name_free(db, body.kind, body.name)
    v = ViewDef(kind=body.kind, name=body.name.strip(), description=body.description, columns=_clean(body), is_default=body.is_default, created_by=user.id)
    db.add(v)
    db.flush()
    _one_default(db, v)
    write_audit(db, user, "create", "view", v.id, after={"kind": v.kind, "name": v.name})
    db.commit()
    return _out(v, db)


def _view_or_404(db: Session, vid: uuid.UUID) -> ViewDef:
    v = db.get(ViewDef, vid)
    if v is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "View not found")
    return v


@router.put("/{view_id}")
def update_view(view_id: uuid.UUID, body: ViewIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    v = _view_or_404(db, view_id)
    if body.kind != v.kind:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A view cannot change its kind")
    if not _may_configure(user, v.kind):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only Admin, PMO or a Project Manager can change the plan view" if v.kind == "plan" else "You cannot change views")
    _name_free(db, v.kind, body.name, v.id)
    v.name, v.description, v.columns, v.is_default = body.name.strip(), body.description, _clean(body), body.is_default
    db.flush()
    _one_default(db, v)
    write_audit(db, user, "update", "view", v.id, after={"kind": v.kind, "name": v.name})
    db.commit()
    return _out(v, db)


@router.delete("/{view_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_view(view_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    v = _view_or_404(db, view_id)
    if not _may_configure(user, v.kind):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only Admin, PMO or a Project Manager can delete a plan view" if v.kind == "plan" else "You cannot delete views")
    db.execute(update(Project).where(Project.plan_view_id == v.id).values(plan_view_id=None))
    write_audit(db, user, "delete", "view", v.id, before={"kind": v.kind, "name": v.name})
    db.delete(v)
    db.commit()


# ------------------------------------------------------------------------------------------------ a project's plan view
def effective_plan_view(db: Session, project: Project) -> ViewDef | None:
    v = db.get(ViewDef, project.plan_view_id) if project.plan_view_id else None
    return v or db.scalar(select(ViewDef).where(ViewDef.kind == "plan", ViewDef.is_default.is_(True)))


@project_router.get("/{project_id}/plan-view")
def get_plan_view(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    v = effective_plan_view(db, p)
    return {"view": _out(v) if v else None, "chosen": str(p.plan_view_id) if p.plan_view_id else None, "can_choose": _may_configure(user, "plan")}


class ChooseIn(BaseModel):
    view_id: Optional[uuid.UUID] = None


@project_router.put("/{project_id}/plan-view")
def choose_plan_view(project_id: uuid.UUID, body: ChooseIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    if not _may_configure(user, "plan"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only Admin, PMO or a Project Manager can choose the plan view")
    if body.view_id is not None:
        v = db.get(ViewDef, body.view_id)
        if v is None or v.kind != "plan":
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Plan view not found")
    p.plan_view_id = body.view_id
    write_audit(db, user, "update", "project", p.id, after={"plan_view_id": str(body.view_id) if body.view_id else None}, project_id=p.id)
    db.commit()
    return get_plan_view(project_id, db, user)
