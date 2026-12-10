"""/projects/{project_id}/org: the project's own Departments → Teams → team organisation charts.

Reading needs access to the project. Changing anything needs an Admin account (Super Admin). Every query is scoped to the project in the address, so a
department, team or node of another project is never found here; a team moves only between departments of the same project; a tree is saved as a
whole for one team, and its nodes can only hang under nodes of that same team."""
import json
import uuid
from datetime import timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.models import User
from app.db.base import utcnow
from app.models.org import LINK_KINDS, NODE_KINDS, OrgCanvas, OrgDepartment, OrgLink, OrgNode, OrgSection, OrgTeam, OrgVersion
from app.models.governance import HierarchyTeam
from app.models.org import CustomerOrgCanvas

SIDES = ("wfx", "customer")


class Owner:
    """Whose hierarchy: a project's, or a customer's own (Customer Hub). Both have a WFX tab and a Customer tab (side)."""

    def __init__(self, project_id: uuid.UUID | None = None, customer_id: uuid.UUID | None = None):
        self.project_id, self.customer_id = project_id, customer_id

    @classmethod
    def of(cls, v) -> "Owner":
        return v if isinstance(v, Owner) else cls(project_id=v)

    @property
    def kw(self) -> dict:
        return {"project_id": self.project_id} if self.project_id else {"customer_id": self.customer_id}

    def where(self, model, side: str | None = None):
        c = model.project_id == self.project_id if self.project_id else model.customer_id == self.customer_id
        return c if side is None else (c & (model.side == side))

    def customer_of(self, db) -> uuid.UUID | None:
        if self.customer_id:
            return self.customer_id
        from app.models import Project
        return db.scalar(select(Project.customer_id).where(Project.id == self.project_id))

project_router = APIRouter()


# ------------------------------------------------------------------------------------------------ share for viewing
class ViewerIn(BaseModel):
    user_id: uuid.UUID


def _viewers(db: Session, project_id: uuid.UUID) -> dict:
    from app.models import UserProjectAccess

    rows = db.execute(select(User, UserProjectAccess.access_level).join(UserProjectAccess, UserProjectAccess.user_id == User.id).where(UserProjectAccess.project_id == project_id).order_by(User.full_name)).all()
    return {"items": [{"id": str(u.id), "name": u.full_name, "designation": u.designation, "level": lv} for u, lv in rows]}


@project_router.get("/{project_id}/viewers")
def list_viewers(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Who has been given this project, and whether to work on it (full) or only to see it (view)."""
    project_or_404(db, user, project_id)
    return _viewers(db, project_id)


@project_router.post("/{project_id}/viewers")
def add_viewer(project_id: uuid.UUID, body: ViewerIn, db: Session = Depends(get_db), user: User = Depends(require("projects.share"))):
    """Lets someone see this project without changing it. Only people who work on the project can share it (a view-only person cannot)."""
    from app.core.deps import accessible_project_ids
    from app.models import UserProjectAccess

    p = project_or_404(db, user, project_id)
    u = db.get(User, body.user_id)
    if u is None or u.status != "ACTIVE":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose an active user")
    if u.account_type == "customer" and u.customer_id != p.customer_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user can only see their own customer's projects")
    allowed = accessible_project_ids(db, u)
    if allowed is not None and p.id not in allowed:
        db.add(UserProjectAccess(user_id=u.id, project_id=p.id, access_level="view"))
        write_audit(db, user, "create", "project_viewer", u.id, after={"project": p.code, "user": u.email, "level": "view"}, project_id=p.id)
        db.commit()
    return _viewers(db, project_id)


@project_router.delete("/{project_id}/viewers/{uid}")
def remove_viewer(project_id: uuid.UUID, uid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects.share"))):
    """Takes back a view-only share. Someone who works on the project is not removed here."""
    from app.models import UserProjectAccess

    project_or_404(db, user, project_id)
    row = db.query(UserProjectAccess).filter(UserProjectAccess.user_id == uid, UserProjectAccess.project_id == project_id).first()
    if row is None or row.access_level != "view":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a view-only share can be taken back here")
    db.delete(row)
    write_audit(db, user, "delete", "project_viewer", uid, before={"level": "view"}, project_id=project_id)
    db.commit()
    return _viewers(db, project_id)
SUGGESTED = ["ERP", "Finance", "PLM", "PPC", "Customer"]


def _can_edit(user: User) -> bool:
    return user.is_admin


def _editor(user: User) -> None:
    if not _can_edit(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a Super Admin can change the project's departments, teams and charts")


def _dept(db: Session, pid: uuid.UUID, did: uuid.UUID) -> OrgDepartment:
    d = db.get(OrgDepartment, did)
    if d is None or d.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Department not found in this project")
    return d


def _team(db: Session, pid: uuid.UUID, tid: uuid.UUID) -> OrgTeam:
    t = db.get(OrgTeam, tid)
    if t is None or t.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found in this project")
    return t


def _name_free(db: Session, model, name: str, ignore: uuid.UUID | None = None, **scope) -> None:
    q = select(model.id).where(func.lower(model.name) == name.strip().lower(), *[getattr(model, k) == v for k, v in scope.items()])
    if ignore:
        q = q.where(model.id != ignore)
    if db.scalar(q):
        raise HTTPException(status.HTTP_409_CONFLICT, f"There is already one called {name.strip()} here")


def _overview(db: Session, pid: uuid.UUID, user: User) -> dict:
    depts = list(db.scalars(select(OrgDepartment).where(OrgDepartment.project_id == pid).order_by(OrgDepartment.position, OrgDepartment.created_at)))
    teams = list(db.scalars(select(OrgTeam).where(OrgTeam.project_id == pid).order_by(OrgTeam.position, OrgTeam.created_at)))
    counts = {tid: (n, p) for tid, n, p in db.execute(select(OrgNode.team_id, func.count(), func.count(OrgNode.user_id)).where(OrgNode.project_id == pid).group_by(OrgNode.team_id)).all()}
    return {"can_edit": _can_edit(user), "suggestions": [s for s in SUGGESTED if s.lower() not in {d.name.lower() for d in depts}],
            "departments": [{"id": str(d.id), "name": d.name, "position": d.position,
                             "teams": [{"id": str(t.id), "name": t.name, "position": t.position, "nodes": counts.get(t.id, (0, 0))[0], "people": counts.get(t.id, (0, 0))[1]} for t in teams if t.department_id == d.id]}
                            for d in depts]}


@project_router.get("/{project_id}/org")
def overview(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    return _overview(db, project_id, user)


class NameIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class DeptPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=120)


class TeamPatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=150)
    department_id: Optional[uuid.UUID] = None  # move the team (with its chart) to another department of the same project


class OrderIn(BaseModel):
    ids: list[uuid.UUID] = Field(max_length=200)


@project_router.post("/{project_id}/org/departments", status_code=status.HTTP_201_CREATED)
def add_department(project_id: uuid.UUID, body: NameIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    _name_free(db, OrgDepartment, body.name, project_id=project_id)
    last = db.scalar(select(func.max(OrgDepartment.position)).where(OrgDepartment.project_id == project_id)) or 0
    d = OrgDepartment(project_id=project_id, name=body.name.strip(), position=last + 1)
    db.add(d)
    db.flush()
    write_audit(db, user, "create", "project_department", d.id, after={"name": d.name}, project_id=project_id)
    db.commit()
    return _overview(db, project_id, user)


@project_router.patch("/{project_id}/org/departments/{did}")
def edit_department(project_id: uuid.UUID, did: uuid.UUID, body: DeptPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    d = _dept(db, project_id, did)
    if body.name is not None:
        _name_free(db, OrgDepartment, body.name, d.id, project_id=project_id)
        before, d.name = d.name, body.name.strip()
        write_audit(db, user, "update", "project_department", d.id, before={"name": before}, after={"name": d.name}, project_id=project_id)
    db.commit()
    return _overview(db, project_id, user)


@project_router.delete("/{project_id}/org/departments/{did}")
def delete_department(project_id: uuid.UUID, did: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Removes the department with its teams and their charts."""
    project_or_404(db, user, project_id)
    _editor(user)
    d = _dept(db, project_id, did)
    write_audit(db, user, "delete", "project_department", d.id, before={"name": d.name}, project_id=project_id)
    for t in db.scalars(select(OrgTeam).where(OrgTeam.department_id == d.id)):
        db.query(OrgNode).filter(OrgNode.team_id == t.id).delete()
        db.delete(t)
    db.delete(d)
    db.commit()
    return _overview(db, project_id, user)


@project_router.post("/{project_id}/org/departments/order")
def order_departments(project_id: uuid.UUID, body: OrderIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    for i, did in enumerate(body.ids, 1):
        _dept(db, project_id, did).position = i
    db.commit()
    return _overview(db, project_id, user)


@project_router.post("/{project_id}/org/departments/{did}/teams", status_code=status.HTTP_201_CREATED)
def add_team(project_id: uuid.UUID, did: uuid.UUID, body: NameIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    d = _dept(db, project_id, did)
    _name_free(db, OrgTeam, body.name, department_id=d.id)
    last = db.scalar(select(func.max(OrgTeam.position)).where(OrgTeam.department_id == d.id)) or 0
    t = OrgTeam(project_id=project_id, department_id=d.id, name=body.name.strip(), position=last + 1)
    db.add(t)
    db.flush()
    write_audit(db, user, "create", "project_team", t.id, after={"name": t.name, "department": d.name}, project_id=project_id)
    db.commit()
    return _overview(db, project_id, user)


@project_router.patch("/{project_id}/org/teams/{tid}")
def edit_team(project_id: uuid.UUID, tid: uuid.UUID, body: TeamPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    t = _team(db, project_id, tid)
    before = {"name": t.name, "department_id": str(t.department_id)}
    if body.department_id is not None and body.department_id != t.department_id:
        d = _dept(db, project_id, body.department_id)  # only a department of this same project
        _name_free(db, OrgTeam, body.name or t.name, t.id, department_id=d.id)
        t.department_id = d.id
        t.position = (db.scalar(select(func.max(OrgTeam.position)).where(OrgTeam.department_id == d.id)) or 0) + 1
    if body.name is not None:
        _name_free(db, OrgTeam, body.name, t.id, department_id=t.department_id)
        t.name = body.name.strip()
    write_audit(db, user, "update", "project_team", t.id, before=before, after={"name": t.name, "department_id": str(t.department_id)}, project_id=project_id)
    db.commit()
    return _overview(db, project_id, user)


@project_router.delete("/{project_id}/org/teams/{tid}")
def delete_team(project_id: uuid.UUID, tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    t = _team(db, project_id, tid)
    write_audit(db, user, "delete", "project_team", t.id, before={"name": t.name}, project_id=project_id)
    db.query(OrgNode).filter(OrgNode.team_id == t.id).delete()
    db.delete(t)
    db.commit()
    return _overview(db, project_id, user)


@project_router.post("/{project_id}/org/departments/{did}/teams/order")
def order_teams(project_id: uuid.UUID, did: uuid.UUID, body: OrderIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    d = _dept(db, project_id, did)
    for i, tid in enumerate(body.ids, 1):
        t = _team(db, project_id, tid)
        if t.department_id != d.id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That team is in another department")
        t.position = i
    db.commit()
    return _overview(db, project_id, user)




# ------------------------------------------------------------------------------------------------ a chart: one team's, or the project's own tree (team None)
def _of(team_id: uuid.UUID | None):
    return OrgNode.team_id == team_id if team_id else OrgNode.team_id.is_(None)


def _infer_kind(n: OrgNode, top: bool) -> str:
    if n.kind:
        return n.kind
    if n.user_id:
        return "person"
    return "department" if top else "team"


def _node_out(n: OrgNode, names: dict) -> dict:
    return {"id": str(n.id), "parent_id": str(n.parent_id) if n.parent_id else None, "position": n.position, "designation": n.designation, "color": n.color,
            "hierarchy_team_id": str(n.hierarchy_team_id) if n.hierarchy_team_id else None,
            "user_id": str(n.user_id) if n.user_id else None, "user_name": names.get(n.user_id, (None, None))[0], "user_status": names.get(n.user_id, (None, None))[1],
            "kind": _infer_kind(n, n.parent_id is None), "subtitle": n.subtitle, "description": n.description, "meta": n.meta or None,
            "x": n.x, "y": n.y, "w": n.w, "h": n.h, "collapsed": bool(n.collapsed), "section_id": str(n.section_id) if n.section_id else None, "edge": n.edge or None}


def _nodes(db: Session, owner, team_id: uuid.UUID | None, side: str = "wfx") -> list[dict]:
    o = Owner.of(owner)
    nodes = list(db.scalars(select(OrgNode).where(o.where(OrgNode, side if team_id is None else None), _of(team_id)).order_by(OrgNode.position)))
    names = {u.id: (u.full_name, u.status) for u in db.scalars(select(User).where(User.id.in_([n.user_id for n in nodes if n.user_id])))} if any(n.user_id for n in nodes) else {}
    return [_node_out(n, names) for n in nodes]


def _tree(db: Session, project_id: uuid.UUID, t: OrgTeam, user: User) -> dict:
    d = db.get(OrgDepartment, t.department_id)
    return {"can_edit": _can_edit(user), "team": {"id": str(t.id), "name": t.name}, "department": {"id": str(d.id), "name": d.name}, "nodes": _nodes(db, project_id, t.id)}


@project_router.get("/{project_id}/org/teams/{tid}")
def get_tree(project_id: uuid.UUID, tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    return _tree(db, project_id, _team(db, project_id, tid), user)


def _small(v: Optional[dict], what: str) -> Optional[dict]:
    if v is not None and len(json.dumps(v)) > 6000:
        raise ValueError(f"{what} is too large")
    return v


class NodeIn(BaseModel):
    key: str = Field(min_length=1, max_length=64)  # the node's id, or a temporary key for a new one
    parent_key: Optional[str] = Field(None, max_length=64)
    designation: str = Field("", max_length=120)
    user_id: Optional[uuid.UUID] = None
    color: Optional[str] = Field(None, max_length=20)
    hierarchy_team_id: Optional[uuid.UUID] = None
    # canvas fields: when left out, what the box already has is kept (so the older tree editor never wipes the canvas layout)
    kind: Optional[str] = Field(None, max_length=20)
    subtitle: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = Field(None, max_length=4000)
    meta: Optional[dict] = None
    x: Optional[float] = None
    y: Optional[float] = None
    w: Optional[float] = Field(None, ge=40, le=2000)
    h: Optional[float] = Field(None, ge=24, le=2000)
    collapsed: Optional[bool] = None
    section_key: Optional[str] = Field(None, max_length=64)
    edge: Optional[dict] = None

    @field_validator("meta")
    @classmethod
    def _meta(cls, v):
        return _small(v, "The box's details")

    @field_validator("edge")
    @classmethod
    def _edge(cls, v):
        return _small(v, "The line's style")


class TreeIn(BaseModel):
    nodes: list[NodeIn] = Field(max_length=1000)  # in display order: siblings keep this order


def _take_id(db: Session, model, row, key: str) -> None:
    """A new row keeps the id the editor gave it (a fresh UUID, or the id from a restored version), so the editor never has to swap keys after saving."""
    try:
        rid = uuid.UUID(key)
    except ValueError:
        return
    if db.get(model, rid) is None:
        row.id = rid


LAYOUT_FIELDS = ("kind", "subtitle", "description", "meta", "x", "y", "w", "h", "collapsed", "edge")


def _save_nodes(db: Session, owner, team_id: uuid.UUID | None, nodes: list[NodeIn], sections: dict[str, uuid.UUID] | None = None, side: str = "wfx") -> tuple[dict[str, uuid.UUID], bool, set]:
    """Saves one chart's boxes as a whole, keeping each box's id when its key is that id, so its place on the canvas, its links and every reference
    to it survive. Boxes left out are removed. Returns (key -> id, whether who-is-above-whom or who-is-in-it changed, the people before)."""
    keys = [n.key for n in nodes]
    if len(set(keys)) != len(keys):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two boxes have the same key")
    linked = {n.hierarchy_team_id for n in nodes if n.hierarchy_team_id}
    if linked and db.scalar(select(HierarchyTeam.id).where(HierarchyTeam.id.in_(linked), HierarchyTeam.kind == "product").limit(1)):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The product team is central and is not part of a project's hierarchy. Its people already have access to every project.")
    o = Owner.of(owner)
    if team_id is None and linked:  # a team box on the Customer tab is a customer team; on the WFX tab, a WFX team
        wrong = db.scalar(select(HierarchyTeam.name).where(HierarchyTeam.id.in_(linked), (HierarchyTeam.kind != "customer") if side == "customer" else (HierarchyTeam.kind == "customer")).limit(1))
        if wrong:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{wrong} belongs on the {'WFX' if side == 'customer' else 'Customer'} tab")
    by = {n.key: n for n in nodes}
    for n in nodes:
        if not n.designation.strip() and not n.user_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Every box needs a name or a person")
        if n.kind is not None and n.kind not in NODE_KINDS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown box type '{n.kind}'")
        if n.kind == "person" and not n.user_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation or 'A person box'}' needs a person")
        if n.parent_key is not None and n.parent_key not in by:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation}' hangs under a box that is not in this chart")
        if n.parent_key == n.key:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation}' cannot be its own parent")
        seen, cur = {n.key}, n.parent_key  # nobody may end up reporting to themselves through the chain
        while cur is not None:
            if cur in seen:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation}' would report to itself through the chain")
            seen.add(cur)
            cur = by[cur].parent_key
    rows = {str(r.id): r for r in db.scalars(select(OrgNode).where(o.where(OrgNode, side if team_id is None else None), _of(team_id)))}
    old_people = {r.user_id for r in rows.values() if r.user_id}
    cust = o.customer_of(db) if team_id is None else None
    for uid in {n.user_id for n in nodes if n.user_id}:
        u = db.get(User, uid)
        if u is None or (u.status != "ACTIVE" and uid not in old_people):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be placed in the chart")
        if team_id is None and side == "customer" and (u.account_type != "customer" or u.customer_id != cust):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name} is not a contact of this customer. The Customer tab holds the customer's own people.")
    if team_id is None:  # one person, one box: a second team is a membership link, not a copy of the person
        before: dict = {}
        for r in rows.values():
            if r.user_id:
                before[r.user_id] = before.get(r.user_id, 0) + 1
        after: dict = {}
        for n in nodes:
            if n.user_id:
                after[n.user_id] = after.get(n.user_id, 0) + 1
        for uid, c in after.items():
            if c > max(1, before.get(uid, 0)):
                u = db.get(User, uid)
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name if u else 'This person'} is already in the tree. Link them to the other team as a member instead of adding them twice.")

    def sig(parent, uid, desig, team, kind):
        return (str(parent) if parent else None, str(uid) if uid else None, (desig or "").strip(), str(team) if team else None, kind)

    before_sig = {k: sig(r.parent_id, r.user_id, r.designation, r.hierarchy_team_id, _infer_kind(r, r.parent_id is None)) for k, r in rows.items()}
    made: dict[str, OrgNode] = {}
    for n in nodes:  # create the new boxes first, without a parent, so any box can then point at any other
        row = rows.get(n.key)
        if row is None:
            row = OrgNode(**o.kw, side=side if team_id is None else "wfx", team_id=team_id, designation=n.designation.strip(), position=0)
            _take_id(db, OrgNode, row, n.key)
            db.add(row)
        made[n.key] = row
    db.flush()
    order: dict[str | None, int] = {}
    for n in nodes:
        row = made[n.key]
        order[n.parent_key] = order.get(n.parent_key, 0) + 1
        row.parent_id = made[n.parent_key].id if n.parent_key else None
        row.position = order[n.parent_key]
        row.designation, row.user_id, row.color, row.hierarchy_team_id = n.designation.strip(), n.user_id, n.color, n.hierarchy_team_id
        given = n.model_fields_set
        for f in LAYOUT_FIELDS:
            if f in given:
                setattr(row, f, bool(n.collapsed) if f == "collapsed" else getattr(n, f))
        if "section_key" in given:
            row.section_id = (sections or {}).get(n.section_key) if n.section_key else None
    gone = [r.id for k, r in rows.items() if k not in by]
    if gone:
        db.query(OrgLink).filter(or_(OrgLink.source_id.in_(gone), OrgLink.target_id.in_(gone))).delete(synchronize_session=False)
        db.flush()
        db.query(OrgNode).filter(OrgNode.id.in_(gone)).delete(synchronize_session=False)
    db.flush()
    out = {k: r.id for k, r in made.items()}
    after_sig = {str(out[n.key]): sig(out[n.parent_key] if n.parent_key else None, n.user_id, n.designation, n.hierarchy_team_id, _infer_kind(made[n.key], n.parent_key is None)) for n in nodes}
    return out, before_sig != after_sig, old_people


def _save(db: Session, user: User, project_id: uuid.UUID, team_id: uuid.UUID | None, body: TreeIn) -> None:
    """Replaces one chart as a whole: only its own boxes; other charts and other projects are untouched."""
    _, _, old_people = _save_nodes(db, project_id, team_id, body.nodes)
    write_audit(db, user, "update", "project_tree" if team_id is None else "project_team_chart", team_id or project_id, before={"people": len(old_people)},
                after={"boxes": len(body.nodes), "people": sum(1 for n in body.nodes if n.user_id)}, project_id=project_id)
    if team_id is None:
        _bump(db, project_id, user)
    db.commit()


@project_router.put("/{project_id}/org/teams/{tid}/tree")
def save_tree(project_id: uuid.UUID, tid: uuid.UUID, body: TreeIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    t = _team(db, project_id, tid)
    _save(db, user, project_id, t.id, body)
    return _tree(db, project_id, t, user)


def _grant_tree_people(db: Session, p, user_ids) -> None:
    from app.api.hierarchy import _grant_if_missing  # everyone placed in the tree can open the project

    for uid in set(user_ids):
        u = db.get(User, uid)
        if u is not None and u.status == "ACTIVE" and (u.account_type != "customer" or u.customer_id == p.customer_id):
            _grant_if_missing(db, p, u)


@project_router.get("/{project_id}/org/tree")
def get_project_tree(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The project's own tree: the project at the top, its branches and people under it, drawn and edited directly."""
    p = project_or_404(db, user, project_id)
    return {"can_edit": _can_edit(user), "project": {"id": str(p.id), "code": p.code, "name": p.name}, "nodes": _nodes(db, project_id, None)}


@project_router.put("/{project_id}/org/tree")
def save_project_tree(project_id: uuid.UUID, body: TreeIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    p = project_or_404(db, user, project_id)
    _save(db, user, project_id, None, body)
    _grant_tree_people(db, p, [n.user_id for n in body.nodes if n.user_id])
    db.commit()
    return get_project_tree(project_id, db, user)


# ------------------------------------------------------------------------------------------------ the hierarchy canvas: the tree plus links, sections, layout
class LinkIn(BaseModel):
    key: str = Field(min_length=1, max_length=64)
    source_key: str = Field(min_length=1, max_length=64)
    target_key: str = Field(min_length=1, max_length=64)
    kind: str = Field(max_length=20)
    label: Optional[str] = Field(None, max_length=120)
    notes: Optional[str] = Field(None, max_length=4000)
    style: Optional[dict] = None

    @field_validator("style")
    @classmethod
    def _style(cls, v):
        return _small(v, "The connector's style")


class SectionIn(BaseModel):
    key: str = Field(min_length=1, max_length=64)
    kind: str = Field("section", pattern="^(section|note)$")
    name: str = Field("", max_length=150)
    description: Optional[str] = Field(None, max_length=4000)
    color: Optional[str] = Field(None, max_length=20)
    x: float = 0
    y: float = 0
    w: float = Field(480, ge=60, le=20000)
    h: float = Field(320, ge=30, le=20000)
    collapsed: bool = False


class CanvasIn(BaseModel):
    revision: int = 0
    nodes: list[NodeIn] = Field(max_length=1000)
    links: list[LinkIn] = Field(default_factory=list, max_length=3000)
    sections: list[SectionIn] = Field(default_factory=list, max_length=300)
    root: Optional[dict] = None
    viewport: Optional[dict] = None
    settings: Optional[dict] = None
    force: bool = False  # save over a newer revision (the editor asks first)

    @field_validator("root", "viewport", "settings")
    @classmethod
    def _dicts(cls, v):
        return _small(v, "The canvas settings")


class VersionIn(BaseModel):
    label: Optional[str] = Field(None, max_length=120)


def _canvas_row(db: Session, owner, lock: bool = False):
    o = Owner.of(owner)
    model, key = (OrgCanvas, "project_id") if o.project_id else (CustomerOrgCanvas, "customer_id")
    q = select(model).where(getattr(model, key) == (o.project_id or o.customer_id))
    if lock and db.bind.dialect.name != "sqlite":
        q = q.with_for_update()
    row = db.scalar(q)
    if row is None:
        row = model(**{key: o.project_id or o.customer_id}, revision=0)
        db.add(row)
        db.flush()
    return row


def _bump(db: Session, owner, user: User):
    c = _canvas_row(db, owner)
    c.revision = (c.revision or 0) + 1
    c.updated_at, c.updated_by = utcnow(), user.id
    return c


def _view(c, side: str) -> dict:
    """The tab's own canvas settings: the WFX tab uses the row's columns, the Customer tab its customer_view."""
    if c is None:
        return {"root": None, "viewport": None, "settings": None}
    if side == "customer":
        v = c.customer_view or {}
        return {"root": v.get("root"), "viewport": v.get("viewport"), "settings": v.get("settings")}
    return {"root": c.root, "viewport": c.viewport, "settings": c.settings}


def _doc(db: Session, owner, side: str = "wfx") -> dict:
    """The canvas as data, independent of how it is drawn: boxes (the hierarchy), links, sections and the canvas settings."""
    o = Owner.of(owner)
    model = OrgCanvas if o.project_id else CustomerOrgCanvas
    c = db.scalar(select(model).where(model.project_id == o.project_id if o.project_id else model.customer_id == o.customer_id))
    links = list(db.scalars(select(OrgLink).where(o.where(OrgLink, side)).order_by(OrgLink.created_at)))
    secs = list(db.scalars(select(OrgSection).where(o.where(OrgSection, side)).order_by(OrgSection.position, OrgSection.created_at)))
    return {
        "revision": c.revision if c else 0, "updated_at": c.updated_at.isoformat() if c and c.updated_at else None, **_view(c, side),
        "nodes": _nodes(db, o, None, side),
        "links": [{"id": str(k.id), "source_id": str(k.source_id), "target_id": str(k.target_id), "kind": k.kind, "label": k.label, "notes": k.notes, "style": k.style or None} for k in links],
        "sections": [{"id": str(s.id), "kind": s.kind, "name": s.name, "description": s.description, "color": s.color, "x": s.x, "y": s.y, "w": s.w, "h": s.h, "collapsed": bool(s.collapsed)} for s in secs],
    }


def _summary(doc: dict) -> dict:
    return {"boxes": len(doc["nodes"]), "people": len({n["user_id"] for n in doc["nodes"] if n["user_id"]}), "links": len(doc["links"]), "sections": sum(1 for s in doc["sections"] if s["kind"] == "section")}


def _snapshot(db: Session, owner, user: User, label: str | None, auto: bool, doc: dict | None = None, side: str = "wfx") -> OrgVersion:
    o = Owner.of(owner)
    doc = doc or _doc(db, o, side)
    v = OrgVersion(**o.kw, side=side, created_by=user.id, label=label, auto=auto, summary=_summary(doc), snapshot=doc)
    db.add(v)
    db.flush()
    if auto:  # keep the newest 60 automatic versions of each tab; named ones stay
        old = list(db.scalars(select(OrgVersion.id).where(o.where(OrgVersion, side), OrgVersion.auto.is_(True)).order_by(OrgVersion.created_at.desc()).offset(60)))
        if old:
            db.query(OrgVersion).filter(OrgVersion.id.in_(old)).delete(synchronize_session=False)
    return v


def _people(db: Session, o: Owner, side: str) -> list[dict]:
    """Who can be placed on this tab: the customer's own contacts on the Customer tab; WFX people (not customer contacts) on the WFX tab."""
    q = select(User).where(User.status == "ACTIVE")
    q = q.where(User.account_type == "customer", User.customer_id == o.customer_of(db)) if side == "customer" else q.where(User.account_type != "customer")
    return [{"id": str(u.id), "name": u.full_name, "designation": u.designation} for u in db.scalars(q.order_by(func.lower(User.full_name)))]


# ------------------------------------------------------------------------------------------------ the canvas, for any owner and either tab
def canvas_out(db: Session, o: Owner, side: str, user: User, can_edit: bool, head: dict) -> dict:
    return {"can_edit": can_edit, "side": side, "project": head, "people": _people(db, o, side), **_doc(db, o, side)}


def canvas_save(db: Session, o: Owner, side: str, body: "CanvasIn", user: User) -> bool:
    """Saves one tab's canvas in one go. The rules of the tree (no loops, one box per person, active people only, the right people on each tab)
    apply as always; links and sections are checked here. Fails with 409 when someone else saved a newer revision since this editor loaded it.
    Returns whether who-is-above-whom changed."""
    c = _canvas_row(db, o, lock=True)
    if body.revision != (c.revision or 0) and not body.force:
        raise HTTPException(status.HTTP_409_CONFLICT, "Someone else changed this hierarchy since you opened it. Reload to see their changes, or save yours over them.")
    before = _doc(db, o, side)
    skeys = [s.key for s in body.sections]
    if len(set(skeys)) != len(skeys):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two sections have the same key")
    srows = {str(r.id): r for r in db.scalars(select(OrgSection).where(o.where(OrgSection, side)))}
    smap: dict[str, uuid.UUID] = {}
    for i, s in enumerate(body.sections):
        r = srows.get(s.key)
        if r is None:
            r = OrgSection(**o.kw, side=side)
            _take_id(db, OrgSection, r, s.key)
            db.add(r)
        r.kind, r.name, r.description, r.color, r.x, r.y, r.w, r.h, r.collapsed, r.position = s.kind, s.name.strip(), s.description, s.color, s.x, s.y, s.w, s.h, s.collapsed, i
        db.flush()
        smap[s.key] = r.id
    for n in body.nodes:
        if n.section_key and n.section_key not in smap:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A box sits in a section that is not on the canvas")
    ids, changed, _ = _save_nodes(db, o, None, body.nodes, smap, side)
    for k, r in srows.items():
        if k not in smap:
            db.delete(r)
    users = {n.key: n.user_id for n in body.nodes}
    lrows = {str(r.id): r for r in db.scalars(select(OrgLink).where(o.where(OrgLink, side)))}
    seen: set = set()
    keep: set = set()
    for k in body.links:
        if k.kind not in LINK_KINDS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown relationship type '{k.kind}'")
        if k.source_key not in ids or k.target_key not in ids:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A connection points at a box that is not on the canvas")
        if k.source_key == k.target_key:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A box cannot be connected to itself")
        if k.kind == "membership" and (not users.get(k.source_key) or users.get(k.target_key)):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A membership goes from a person to a team")
        trio = (ids[k.source_key], ids[k.target_key], k.kind)
        if trio in seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The same connection is there twice")
        seen.add(trio)
        r = lrows.get(k.key)
        if r is None:
            r = OrgLink(**o.kw, side=side)
            _take_id(db, OrgLink, r, k.key)
            db.add(r)
        r.source_id, r.target_id, r.kind, r.label, r.notes, r.style = ids[k.source_key], ids[k.target_key], k.kind, (k.label or "").strip() or None, k.notes, k.style
        db.flush()
        keep.add(str(r.id))
    for k, r in lrows.items():
        if k not in keep:
            db.delete(r)
    if side == "customer":
        c.customer_view = {"root": body.root, "viewport": body.viewport, "settings": body.settings}
    else:
        c.root, c.viewport, c.settings = body.root, body.viewport, body.settings
    c.revision = (c.revision or 0) + 1
    c.updated_at, c.updated_by = utcnow(), user.id
    db.flush()
    if changed:
        write_audit(db, user, "update", "project_tree" if o.project_id else "customer_tree", o.project_id or o.customer_id, before=_summary(before),
                    after={"side": side, "boxes": len(body.nodes), "links": len(body.links)}, project_id=o.project_id)
    last = db.scalar(select(OrgVersion.created_at).where(o.where(OrgVersion, side)).order_by(OrgVersion.created_at.desc()).limit(1))
    stale = last is None or (utcnow() - (last if last.tzinfo else last.replace(tzinfo=timezone.utc))) > timedelta(minutes=15)
    if before["nodes"] and (changed or stale):  # keep the state from before this change, so it can be restored
        _snapshot(db, o, user, None, True, before, side)
    return changed


def versions_list(db: Session, o: Owner, side: str) -> dict:
    rows = list(db.scalars(select(OrgVersion).where(o.where(OrgVersion, side)).order_by(OrgVersion.created_at.desc()).limit(100)))
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_([r.created_by for r in rows if r.created_by])))} if rows else {}
    return {"items": [{"id": str(r.id), "created_at": r.created_at.isoformat(), "by": names.get(r.created_by), "label": r.label, "auto": r.auto, "summary": r.summary} for r in rows]}


def version_get(db: Session, o: Owner, vid: uuid.UUID) -> dict:
    v = db.get(OrgVersion, vid)
    if v is None or (v.project_id != o.project_id if o.project_id else v.customer_id != o.customer_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found")
    return {"id": str(v.id), "created_at": v.created_at.isoformat(), "label": v.label, "side": v.side, "snapshot": v.snapshot}


def _side(side: str) -> str:
    if side not in SIDES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "side is wfx or customer")
    return side


# ------------------------------------------------------------------------------------------------ a project's canvas (its Customer and WFX tabs)
def _head(p) -> dict:
    return {"id": str(p.id), "code": p.code, "name": p.name}


@project_router.get("/{project_id}/org/canvas")
def get_canvas(project_id: uuid.UUID, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    return canvas_out(db, Owner(project_id=project_id), _side(side), user, _can_edit(user), _head(p))


@project_router.put("/{project_id}/org/canvas")
def save_canvas(project_id: uuid.UUID, body: CanvasIn, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    _editor(user)
    o = Owner(project_id=project_id)
    if canvas_save(db, o, _side(side), body, user):
        _grant_tree_people(db, p, [n.user_id for n in body.nodes if n.user_id])  # everyone placed in the tree can open the project
    db.commit()
    return get_canvas(project_id, side, db, user)


@project_router.get("/{project_id}/org/canvas/versions")
def list_versions(project_id: uuid.UUID, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    return versions_list(db, Owner(project_id=project_id), _side(side))


@project_router.post("/{project_id}/org/canvas/versions")
def save_version(project_id: uuid.UUID, body: VersionIn, side: str = "wfx", db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    v = _snapshot(db, Owner(project_id=project_id), user, (body.label or "").strip() or "Saved version", auto=False, side=_side(side))
    db.commit()
    return {"id": str(v.id)}


@project_router.get("/{project_id}/org/canvas/versions/{vid}")
def get_version(project_id: uuid.UUID, vid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    return version_get(db, Owner(project_id=project_id), vid)
