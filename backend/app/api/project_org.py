"""/projects/{project_id}/org: the project's own Departments → Teams → team organisation charts.

Reading needs access to the project. Changing anything needs an Admin account (Super Admin). Every query is scoped to the project in the address, so a
department, team or node of another project is never found here; a team moves only between departments of the same project; a tree is saved as a
whole for one team, and its nodes can only hang under nodes of that same team."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.models import User
from app.models.org import OrgDepartment, OrgTeam, OrgNode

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


def _nodes(db: Session, project_id: uuid.UUID, team_id: uuid.UUID | None) -> list[dict]:
    nodes = list(db.scalars(select(OrgNode).where(OrgNode.project_id == project_id, _of(team_id)).order_by(OrgNode.position)))
    names = {u.id: (u.full_name, u.status) for u in db.scalars(select(User).where(User.id.in_([n.user_id for n in nodes if n.user_id])))} if any(n.user_id for n in nodes) else {}
    return [{"id": str(n.id), "parent_id": str(n.parent_id) if n.parent_id else None, "position": n.position, "designation": n.designation, "color": n.color, "hierarchy_team_id": str(n.hierarchy_team_id) if n.hierarchy_team_id else None,
             "user_id": str(n.user_id) if n.user_id else None, "user_name": names.get(n.user_id, (None, None))[0], "user_status": names.get(n.user_id, (None, None))[1]} for n in nodes]


def _tree(db: Session, project_id: uuid.UUID, t: OrgTeam, user: User) -> dict:
    d = db.get(OrgDepartment, t.department_id)
    return {"can_edit": _can_edit(user), "team": {"id": str(t.id), "name": t.name}, "department": {"id": str(d.id), "name": d.name}, "nodes": _nodes(db, project_id, t.id)}


@project_router.get("/{project_id}/org/teams/{tid}")
def get_tree(project_id: uuid.UUID, tid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    return _tree(db, project_id, _team(db, project_id, tid), user)


class NodeIn(BaseModel):
    key: str = Field(min_length=1, max_length=64)  # the node's id, or a temporary key for a new one
    parent_key: Optional[str] = Field(None, max_length=64)
    designation: str = Field("", max_length=120)
    user_id: Optional[uuid.UUID] = None
    color: Optional[str] = Field(None, max_length=20)
    hierarchy_team_id: Optional[uuid.UUID] = None


class TreeIn(BaseModel):
    nodes: list[NodeIn] = Field(max_length=500)  # in display order: siblings keep this order


def _save(db: Session, user: User, project_id: uuid.UUID, team_id: uuid.UUID | None, body: TreeIn) -> None:
    """Replaces one chart as a whole: only its own boxes; other charts and other projects are untouched."""
    keys = [n.key for n in body.nodes]
    if len(set(keys)) != len(keys):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two boxes have the same key")
    by = {n.key: n for n in body.nodes}
    for n in body.nodes:
        if not n.designation.strip() and not n.user_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Every box needs a name or a person")
        if n.parent_key is not None and n.parent_key not in by:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation}' hangs under a box that is not in this chart")
        seen, cur = {n.key}, n.parent_key  # nobody may end up reporting to themselves through the chain
        while cur is not None:
            if cur in seen:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"'{n.designation}' would report to itself through the chain")
            seen.add(cur)
            cur = by[cur].parent_key
    old_people = set(db.scalars(select(OrgNode.user_id).where(OrgNode.project_id == project_id, _of(team_id), OrgNode.user_id.is_not(None))))
    for uid in {n.user_id for n in body.nodes if n.user_id}:
        u = db.get(User, uid)
        if u is None or (u.status != "ACTIVE" and uid not in old_people):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be placed in the chart")
    db.query(OrgNode).filter(OrgNode.project_id == project_id, _of(team_id)).delete(synchronize_session=False)
    db.flush()
    ids: dict[str, uuid.UUID] = {}
    order: dict[str | None, int] = {}
    pending = list(body.nodes)
    while pending:  # parents first, whatever order the boxes came in
        nxt = []
        for n in pending:
            if n.parent_key is not None and n.parent_key not in ids:
                nxt.append(n)
                continue
            order[n.parent_key] = order.get(n.parent_key, 0) + 1
            row = OrgNode(project_id=project_id, team_id=team_id, parent_id=ids.get(n.parent_key) if n.parent_key else None, position=order[n.parent_key],
                           designation=n.designation.strip(), user_id=n.user_id, color=n.color, hierarchy_team_id=n.hierarchy_team_id)
            db.add(row)
            db.flush()
            ids[n.key] = row.id
        pending = nxt
    write_audit(db, user, "update", "project_tree" if team_id is None else "project_team_chart", team_id or project_id, before={"people": len(old_people)},
                after={"boxes": len(body.nodes), "people": sum(1 for n in body.nodes if n.user_id)}, project_id=project_id)
    db.commit()


@project_router.put("/{project_id}/org/teams/{tid}/tree")
def save_tree(project_id: uuid.UUID, tid: uuid.UUID, body: TreeIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    _editor(user)
    t = _team(db, project_id, tid)
    _save(db, user, project_id, t.id, body)
    return _tree(db, project_id, t, user)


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
    from app.api.hierarchy import _grant_if_missing  # everyone placed in the tree can open the project

    for uid in {n.user_id for n in body.nodes if n.user_id}:
        u = db.get(User, uid)
        if u is not None and u.status == "ACTIVE" and (u.account_type != "customer" or u.customer_id == p.customer_id):
            _grant_if_missing(db, p, u)
    db.commit()
    return get_project_tree(project_id, db, user)
