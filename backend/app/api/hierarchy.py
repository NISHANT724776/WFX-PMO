"""Organisation hierarchy and escalation (phase 8).

* Admin sets, once, the ladder of levels (Management, PMO, Project Manager, ...) and the escalation steps (L1, L2, L3) with response times.
* A project's hierarchy is built automatically from its team: each person sits on the rung that lists their designation.
* A project's escalation matrix starts from the defaults (the people on each step's default rung) and is then edited by hand:
  people are added, removed and reordered. Whoever is put in the matrix becomes part of the project team (project access is granted if missing).
* A task has one owner and any number of helpers, picked from the project team.
"""
import uuid
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import accessible_project_ids, ensure_project_access, get_db, require
from app.models import (
    Customer, EscalationLevel, HierarchyTeam, HierarchyTeamLevel, HierarchyTeamMember, HierarchyLevel, Project, ProjectEscalation, User, UserCustomerAccess, UserProjectAccess, WorkItem, WorkItemAssignee,
)

router = APIRouter()  # /hierarchy (Administration)
project_router = APIRouter()  # /projects/{project_id}/...

DEFAULT_LEVELS = [  # name, description, designations
    ("Management", "Executive sponsors and senior leadership", ["COO", "VP", "AVP", "Management"]),
    ("PMO Lead", "Programme office; owns governance across projects", ["PMO Lead"]),
    ("Project Manager", "Runs one project end to end", ["AM", "PM", "Product manager", "Product owner"]),
    ("Assistant Project Manager", "Supports the project manager", ["APM"]),
    ("Delivery Team", "Consultants, business analysts, developers and testers",
     ["SR. Consultant", "Consultant", "Lead Business analyst", "Business analyst", "Associate Business analyst", "Developer", "QA"]),
    ("Customer Contacts", "People on the customer side", ["Customer contact"]),
]
DEFAULT_ESCALATION = [  # name, response hours, default rung, description
    ("L1 - Project Manager", 24, "Project Manager", "First call when something is stuck"),
    ("L2 - PMO Lead", 48, "PMO Lead", "If L1 has not resolved it in time"),
    ("L3 - Management", 72, "Management", "Executive decision"),
]


def ensure_hierarchy_defaults(db: Session) -> None:
    """Fills the ladder and the escalation steps the first time only; after that an Admin owns them."""
    if db.scalar(select(func.count()).select_from(HierarchyLevel)):
        return
    rungs = {}
    for i, (name, desc, desig) in enumerate(DEFAULT_LEVELS, 1):
        rungs[name] = HierarchyLevel(name=name, rank=i, description=desc, designations=desig)
        db.add(rungs[name])
    db.flush()
    for i, (name, hrs, rung, desc) in enumerate(DEFAULT_ESCALATION, 1):
        db.add(EscalationLevel(name=name, rank=i, response_hours=hrs, description=desc, hierarchy_level_id=rungs[rung].id))
    db.commit()


# ---------------------------------------------------------------------------------------------------------- helpers
def _u(u: User, **extra) -> dict:
    return {"id": str(u.id), "full_name": u.full_name, "email": u.email, "designation": u.designation, "account_type": u.account_type, "customer_id": str(u.customer_id) if u.customer_id else None, **extra}


def _levels(db: Session) -> list[HierarchyLevel]:
    return list(db.scalars(select(HierarchyLevel).order_by(HierarchyLevel.rank, HierarchyLevel.name)))


def _rung_of(user: User, levels: list[HierarchyLevel]) -> uuid.UUID | None:
    d = (user.designation or "").strip().lower()
    if not d:
        return None
    for lv in levels:
        if d in {str(x).strip().lower() for x in (lv.designations or [])}:
            return lv.id
    return None


def level_map(db: Session, project: Project, users: list[User] | None = None) -> dict[uuid.UUID, tuple[int, str]]:
    """user id -> (rank, level name), 1 = top. From the project's hierarchy team when it has one; otherwise from each person's designation (older projects)."""
    from app.core import project_tree as pt

    if pt.has_tree(db, project.id):  # the project's own tree decides
        return pt.depth_map(db, project.id)
    out: dict[uuid.UUID, tuple[int, str]] = {}
    if project.team_id:
        for lv in db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == project.team_id).order_by(HierarchyTeamLevel.position)):
            for uid in db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id)):
                out[uid] = (lv.position, lv.name)
        return out
    levels = _levels(db)
    for u in users if users is not None else team_users(db, project):
        rid = _rung_of(u, levels)
        if rid:
            lv = next(x for x in levels if x.id == rid)
            out[u.id] = (lv.rank, lv.name)
    return out


def team_users(db: Session, project: Project) -> list[User]:
    """The people who work on a project: its owner, everyone granted access (directly or through the customer), the customer's own users and anyone in its escalation matrix."""
    ids: set[uuid.UUID] = set(db.scalars(select(UserProjectAccess.user_id).where(UserProjectAccess.project_id == project.id)))
    ids |= set(db.scalars(select(UserCustomerAccess.user_id).where(UserCustomerAccess.customer_id == project.customer_id)))
    ids |= set(db.scalars(select(User.id).where(User.account_type == "customer", User.customer_id == project.customer_id)))
    ids |= set(db.scalars(select(ProjectEscalation.user_id).where(ProjectEscalation.project_id == project.id)))
    if project.team_id:
        ids |= set(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.team_id == project.team_id)))
    from app.core import project_tree as pt

    ids |= pt.people(db, project.id)  # everyone placed in the project's tree
    if project.manager_id:
        ids.add(project.manager_id)
    if not ids:
        return []
    return list(db.scalars(select(User).where(User.id.in_(ids), User.status == "ACTIVE").order_by(func.lower(User.full_name))))


def _project(db: Session, user: User, pid: uuid.UUID) -> Project:
    ensure_project_access(db, user, pid)
    p = db.get(Project, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return p


def _grant_if_missing(db: Session, project: Project, u: User) -> bool:
    """A person placed in the matrix must be able to open the project: grant full access when they have none. Returns True when a grant was added."""
    if u.account_type in ("admin", "customer") or u.is_global:
        return False
    allowed = accessible_project_ids(db, u)
    if allowed is None or project.id in allowed:
        return False
    db.add(UserProjectAccess(user_id=u.id, project_id=project.id, access_level="full"))
    return True


def grant_access(db: Session, project: Project, user_ids, actor: User | None = None, why: str = "") -> list[str]:
    """Anyone given a place on a project (put on its team, handed a task, a detail line) must be able to OPEN it: grant access when they have none.
    Returns the names of the people who were given access. Each grant is written to the project log."""
    names: list[str] = []
    for uid in dict.fromkeys(user_ids):
        u = db.get(User, uid)
        if u is not None and u.status == "ACTIVE" and _grant_if_missing(db, project, u):
            names.append(u.full_name)
            write_audit(db, actor, "grant", "user_project_access", project.id, after={"project_id": str(project.id), "person": u.full_name, "reason": why or "added to the project"}, project_id=project.id)
    if names:
        db.flush()
    return names


def autofill_matrix(db: Session, project: Project, replace: bool = False) -> None:
    """Puts the project's team on the escalation steps by rung. Existing entries stay unless `replace`."""
    steps = list(db.scalars(select(EscalationLevel).order_by(EscalationLevel.rank)))
    levels = _levels(db)
    team = team_users(db, project)
    if replace:
        db.query(ProjectEscalation).filter(ProjectEscalation.project_id == project.id).delete()
        db.flush()
    have = {(r.escalation_level_id, r.user_id) for r in db.scalars(select(ProjectEscalation).where(ProjectEscalation.project_id == project.id))}
    if project.team_id:  # escalate upwards: L1 is the level just above the bottom one, L2 the next up ...
        tl = list(db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == project.team_id).order_by(HierarchyTeamLevel.position)))
        order = list(reversed(tl[:-1])) if len(tl) > 1 else tl
        for step, lv in zip(steps, order):
            pos = db.scalar(select(func.coalesce(func.max(ProjectEscalation.position), -1)).where(ProjectEscalation.project_id == project.id, ProjectEscalation.escalation_level_id == step.id)) + 1
            for uid in db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id).order_by(HierarchyTeamMember.position)):
                if (step.id, uid) not in have:
                    db.add(ProjectEscalation(project_id=project.id, escalation_level_id=step.id, user_id=uid, position=pos))
                    have.add((step.id, uid))
                    pos += 1
        db.flush()
        return
    for step in steps:
        if step.hierarchy_level_id is None:
            continue
        pos = db.scalar(select(func.coalesce(func.max(ProjectEscalation.position), -1)).where(ProjectEscalation.project_id == project.id, ProjectEscalation.escalation_level_id == step.id)) + 1
        for u in team:
            if _rung_of(u, levels) == step.hierarchy_level_id and (step.id, u.id) not in have:
                db.add(ProjectEscalation(project_id=project.id, escalation_level_id=step.id, user_id=u.id, position=pos))
                have.add((step.id, u.id))
                pos += 1
    db.flush()


def _matrix(db: Session, project: Project) -> dict:
    steps = list(db.scalars(select(EscalationLevel).order_by(EscalationLevel.rank, EscalationLevel.name)))
    rows = list(db.scalars(select(ProjectEscalation).where(ProjectEscalation.project_id == project.id).order_by(ProjectEscalation.position, ProjectEscalation.created_at)))
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_({r.user_id for r in rows})))} if rows else {}
    team = team_users(db, project)
    team_ids = {u.id for u in team}
    everyone = list(db.scalars(select(User).where(User.status == "ACTIVE").order_by(func.lower(User.full_name)).limit(500)))
    lm = level_map(db, project, everyone)
    lname = lambda uid: lm[uid][1] if uid in lm else None  # noqa: E731
    out_steps = []
    for s in steps:
        members = [_u(users[r.user_id], level=lname(r.user_id)) for r in rows if r.escalation_level_id == s.id and r.user_id in users]
        out_steps.append({"id": str(s.id), "name": s.name, "rank": s.rank, "response_hours": s.response_hours, "description": s.description, "members": members})
    allowed_customer = project.customer_id
    people = [_u(u, level=lname(u.id), in_team=u.id in team_ids) for u in everyone if u.account_type != "customer" or u.customer_id == allowed_customer]
    return {"steps": out_steps, "people": people}


# ---------------------------------------------------------------------------------------------------------- Administration
class LevelIn(BaseModel):
    id: Optional[uuid.UUID] = None
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    designations: list[str] = []


class LevelsIn(BaseModel):
    levels: list[LevelIn] = Field(max_length=30)


class StepIn(BaseModel):
    id: Optional[uuid.UUID] = None
    name: str = Field(min_length=2, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    response_hours: Optional[int] = Field(None, ge=1, le=24 * 60)
    hierarchy_level_id: Optional[uuid.UUID] = None


class StepsIn(BaseModel):
    levels: list[StepIn] = Field(max_length=15)


def _admin_view(db: Session) -> dict:
    levels = _levels(db)
    users = list(db.scalars(select(User).where(User.status == "ACTIVE")))
    counts = {lv.id: 0 for lv in levels}
    for u in users:
        r = _rung_of(u, levels)
        if r:
            counts[r] += 1
    unplaced = sum(1 for u in users if _rung_of(u, levels) is None)
    steps = list(db.scalars(select(EscalationLevel).order_by(EscalationLevel.rank, EscalationLevel.name)))
    return {
        "levels": [{"id": str(lv.id), "name": lv.name, "rank": lv.rank, "description": lv.description, "designations": lv.designations or [], "people": counts[lv.id]} for lv in levels],
        "escalation_levels": [{"id": str(s.id), "name": s.name, "rank": s.rank, "description": s.description, "response_hours": s.response_hours,
                               "hierarchy_level_id": str(s.hierarchy_level_id) if s.hierarchy_level_id else None} for s in steps],
        "unplaced_people": unplaced,
    }


@router.get("")
def get_hierarchy(db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    ensure_hierarchy_defaults(db)
    return _admin_view(db)


@router.put("/levels")
def put_levels(body: LevelsIn, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    names = [x.name.strip().lower() for x in body.levels]
    if len(set(names)) != len(names):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two levels have the same name")
    seen: dict[str, str] = {}
    for x in body.levels:
        for d in x.designations:
            k = d.strip().lower()
            if k in seen:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"The designation '{d}' is listed on both '{seen[k]}' and '{x.name}'. A designation belongs to one level.")
            seen[k] = x.name
    before = _admin_view(db)["levels"]
    existing = {lv.id: lv for lv in _levels(db)}
    keep: set[uuid.UUID] = set()
    for i, x in enumerate(body.levels, 1):
        lv = existing.get(x.id) if x.id else None
        if lv is None:
            lv = HierarchyLevel(name=x.name.strip(), rank=i)
            db.add(lv)
        lv.name, lv.rank, lv.description = x.name.strip(), i, x.description
        lv.designations = [d.strip() for d in x.designations if d.strip()]
        db.flush()
        keep.add(lv.id)
    for lid, lv in existing.items():
        if lid not in keep:
            for s in db.scalars(select(EscalationLevel).where(EscalationLevel.hierarchy_level_id == lid)):
                s.hierarchy_level_id = None
            db.delete(lv)
    db.flush()
    write_audit(db, actor, "update", "hierarchy_levels", actor.id, before={"levels": before}, after={"levels": _admin_view(db)["levels"]})
    db.commit()
    return _admin_view(db)


@router.put("/escalation-levels")
def put_steps(body: StepsIn, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    names = [x.name.strip().lower() for x in body.levels]
    if len(set(names)) != len(names):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two escalation levels have the same name")
    rungs = {lv.id for lv in _levels(db)}
    for x in body.levels:
        if x.hierarchy_level_id and x.hierarchy_level_id not in rungs:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown hierarchy level")
    before = _admin_view(db)["escalation_levels"]
    existing = {s.id: s for s in db.scalars(select(EscalationLevel))}
    keep: set[uuid.UUID] = set()
    for i, x in enumerate(body.levels, 1):
        s = existing.get(x.id) if x.id else None
        if s is None:
            s = EscalationLevel(name=x.name.strip(), rank=i)
            db.add(s)
        s.name, s.rank, s.description, s.response_hours, s.hierarchy_level_id = x.name.strip(), i, x.description, x.response_hours, x.hierarchy_level_id
        db.flush()
        keep.add(s.id)
    for sid, s in existing.items():
        if sid not in keep:
            db.query(ProjectEscalation).filter(ProjectEscalation.escalation_level_id == sid).delete()
            db.delete(s)
    db.flush()
    write_audit(db, actor, "update", "escalation_levels", actor.id, before={"levels": before}, after={"levels": _admin_view(db)["escalation_levels"]})
    db.commit()
    return _admin_view(db)


# ---------------------------------------------------------------------------------------------------------- a project's hierarchy and matrix
@project_router.get("/{project_id}/hierarchy")
def project_hierarchy(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The ladder of the project's people: from its hierarchy team's levels, or (older projects) from each person's designation."""
    ensure_hierarchy_defaults(db)
    project = _project(db, user, project_id)
    team = team_users(db, project)
    by_id = {u.id: u for u in team}
    team_row = db.get(HierarchyTeam, project.team_id) if project.team_id else None
    if team_row is not None:
        levels, seen = [], set()
        for lv in db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == team_row.id).order_by(HierarchyTeamLevel.position)):
            ids = [x for x in db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.level_id == lv.id).order_by(HierarchyTeamMember.position)) if x in by_id]
            seen |= set(ids)
            levels.append({"id": str(lv.id), "name": lv.name, "rank": lv.position, "members": [_u(by_id[i], is_owner=i == project.manager_id) for i in ids]})
        unplaced = [_u(u, is_owner=u.id == project.manager_id) for u in team if u.id not in seen]
        return {"levels": levels, "unplaced": unplaced, "team_size": len(team), "team": {"id": str(team_row.id), "name": team_row.name}}
    levels = _levels(db)
    by_rung: dict[uuid.UUID | None, list[dict]] = {}
    for u in team:
        by_rung.setdefault(_rung_of(u, levels), []).append(_u(u, is_owner=u.id == project.manager_id))
    return {"levels": [{"id": str(lv.id), "name": lv.name, "rank": lv.rank, "members": by_rung.get(lv.id, [])} for lv in levels],
            "unplaced": by_rung.get(None, []), "team_size": len(team), "team": None}


class TeamLinkIn(BaseModel):
    team_id: Optional[uuid.UUID] = None


@project_router.put("/{project_id}/hierarchy/team")
def link_project_team(project_id: uuid.UUID, body: TeamLinkIn, db: Session = Depends(get_db), actor: User = Depends(require("projects:read"))):
    """Chooses (or clears) the hierarchy team a project works with. Its people get access to the project and fill the escalation matrix where it is empty."""
    project = _project(db, actor, project_id)
    granted = link_team(db, project, body.team_id)
    project.version = (project.version or 1) + 1
    autofill_matrix(db, project)
    write_audit(db, actor, "update", "project", project.id, after={"team_id": str(body.team_id) if body.team_id else None, "access_granted_to": granted})
    db.commit()
    return {"granted": granted, "team_id": str(body.team_id) if body.team_id else None}


def link_team(db: Session, project: Project, team_id: uuid.UUID | None) -> list[str]:
    if team_id is None:
        project.team_id = None
        return []
    team = db.get(HierarchyTeam, team_id)
    if team is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown team")
    if team.kind == "product":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The product team is central and is not part of a project's hierarchy. Its people already have access to every project.")
    project.team_id = team_id
    db.flush()
    granted = []
    for uid in db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.team_id == team_id)):
        u = db.get(User, uid)
        if u is not None and u.status == "ACTIVE" and (u.account_type != "customer" or u.customer_id == project.customer_id) and _grant_if_missing(db, project, u):
            granted.append(u.email)
    return granted


# ---------------------------------------------------------------------------------------------------------- Teams (Administration)
class TeamLevelIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    is_management: bool = False  # this level gets the management review and counts as management in the KPIs
    user_ids: list[uuid.UUID] = Field(default=[], max_length=100)
    reports_to: dict[uuid.UUID, Optional[uuid.UUID]] = Field(default_factory=dict)  # person -> the person they report to (on a higher level)


class TeamTreeNodeIn(BaseModel):
    key: str = Field(min_length=1, max_length=80)
    parent_key: Optional[str] = Field(None, max_length=80)
    label: str = Field("", max_length=120)
    user_id: Optional[uuid.UUID] = None
    color: Optional[str] = Field(None, max_length=20)


class TeamIn(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    description: Optional[str] = Field(None, max_length=500)
    levels: list[TeamLevelIn] = Field(default_factory=list, max_length=12)
    # drawn as a tree (Administration → Hierarchy): the boxes are kept and the levels are rebuilt from them; `management` names the levels that are management
    tree: Optional[list[TeamTreeNodeIn]] = Field(None, max_length=400)
    management: Optional[list[str]] = None
    kind: Literal["wfx", "customer", "product"] = "wfx"  # product: the central product team, which can open every project and support customer
    customer_id: Optional[uuid.UUID] = None


def _tree_out(db: Session, t: HierarchyTeam, levels: list[dict]) -> list[dict]:
    """The team as boxes. A team saved as a tree gives its boxes back; an older team is drawn from its levels (each person under the one they report
    to, else under the first person of the level above)."""
    if t.tree:
        ids = [uuid.UUID(n["user_id"]) for n in t.tree if n.get("user_id")]
        names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
        return [{**n, "user_name": names.get(uuid.UUID(n["user_id"])) if n.get("user_id") else None} for n in t.tree]
    out, prev = [], None
    for lv in levels:
        here = {m["id"] for m in lv["members"]}
        for m in lv["members"]:
            boss = m["reports_to"] if m["reports_to"] and m["reports_to"] not in here and any(n["key"] == m["reports_to"] for n in out) else prev
            out.append({"key": m["id"], "parent_key": boss, "label": lv["name"], "user_id": m["id"], "user_name": m["full_name"], "color": None})
        if lv["members"]:
            prev = lv["members"][0]["id"]
    return out


def _levels_from_tree(db: Session, t: HierarchyTeam, body: TeamIn) -> list[TeamLevelIn]:
    """Levels from the drawn boxes: a person's level is the number of people above them on their line; the level is named after the role most of
    its people carry (else Level n); each person reports to the nearest person above them."""
    nodes = body.tree or []
    by_key = {n.key: n for n in nodes}
    if len(by_key) != len(nodes):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two boxes have the same key")
    seen: set[uuid.UUID] = set()
    for n in nodes:
        if n.parent_key is not None and n.parent_key not in by_key:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A box hangs under a box that is not in the tree")
        if not n.label.strip() and n.user_id is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Give every box a name or a person")
        if n.user_id is not None:
            if n.user_id in seen:
                u = db.get(User, n.user_id)
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name if u else 'A person'} is in two boxes. A person sits in one place of a team.")
            seen.add(n.user_id)
    kids: dict[Optional[str], list] = {}
    for n in nodes:
        kids.setdefault(n.parent_key, []).append(n)
    order: list[tuple] = []  # (node, depth among people, nearest person above)
    reached: set[str] = set()

    def walk(parent: Optional[str], depth: int, boss: Optional[uuid.UUID], path: set[str]) -> None:
        for n in kids.get(parent, []):
            if n.key in path:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A box cannot hang under itself")
            reached.add(n.key)
            if n.user_id is not None:
                order.append((n, depth, boss))
            walk(n.key, depth + (1 if n.user_id is not None else 0), n.user_id or boss, path | {n.key})

    walk(None, 0, None, set())
    if len(reached) != len(nodes):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A box hangs under itself")
    depth = max((d for _, d, _ in order), default=-1) + 1
    if depth > 12:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A team has at most 12 levels of people")
    was = {lv.name.lower(): lv.is_management for lv in db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == t.id))}
    flagged = {x.strip().lower() for x in body.management} if body.management is not None else None
    levels: list[TeamLevelIn] = []
    taken: set[str] = set()
    for d in range(depth):
        here = [(n, b) for n, dd, b in order if dd == d]
        roles = [n.label.strip() for n, _ in here if n.label.strip()]
        name = max(set(roles), key=lambda r: (roles.count(r), -roles.index(r))) if roles else f"Level {d + 1}"
        if name.lower() in taken:
            name = f"{name} {d + 1}"
        taken.add(name.lower())
        mgmt = name.lower() in flagged if flagged is not None else was.get(name.lower(), d == 0)
        levels.append(TeamLevelIn(name=name[:120], is_management=mgmt, user_ids=[n.user_id for n, _ in here], reports_to={n.user_id: b for n, b in here}))
    return levels


def _team_out(db: Session, t: HierarchyTeam) -> dict:
    levels = []
    for lv in db.scalars(select(HierarchyTeamLevel).where(HierarchyTeamLevel.team_id == t.id).order_by(HierarchyTeamLevel.position)):
        ms = db.execute(select(User, HierarchyTeamMember.reports_to_user_id).join(HierarchyTeamMember, HierarchyTeamMember.user_id == User.id).where(HierarchyTeamMember.level_id == lv.id).order_by(HierarchyTeamMember.position)).all()
        levels.append({"id": str(lv.id), "name": lv.name, "position": lv.position, "is_management": lv.is_management, "members": [{**_u(u), "reports_to": str(rt) if rt else None} for u, rt in ms]})
    n = db.scalar(select(func.count()).select_from(Project).where(Project.team_id == t.id)) or 0
    return {"id": str(t.id), "name": t.name, "description": t.description, "levels": levels, "tree": _tree_out(db, t, levels), "member_count": sum(len(x["members"]) for x in levels), "project_count": n,
            "kind": t.kind, "customer_id": str(t.customer_id) if t.customer_id else None, "customer": c.name if (c := db.get(Customer, t.customer_id) if t.customer_id else None) else None}


def is_customer_contact(u: User) -> bool:
    """A person whose designation is Customer contact (any case, singular or plural)."""
    return (u.designation or "").strip().lower().rstrip("s") == "customer contact"


def _team_or_404(db: Session, tid: uuid.UUID) -> HierarchyTeam:
    t = db.get(HierarchyTeam, tid)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Team not found")
    return t


def _write_team(db: Session, t: HierarchyTeam, body: TeamIn, actor: User | None = None) -> None:
    if body.tree is not None:
        body.levels = _levels_from_tree(db, t, body)
        t.tree = [{"key": n.key, "parent_key": n.parent_key, "label": n.label.strip(), "user_id": str(n.user_id) if n.user_id else None, "color": n.color} for n in body.tree]
    else:
        if not body.levels:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A team needs at least one level")
        t.tree = None  # edited as levels: the tree is drawn from them again
    names = [x.name.strip().lower() for x in body.levels]
    if len(set(names)) != len(names):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Two levels have the same name")
    seen: set[uuid.UUID] = set()
    for lv in body.levels:
        for uid in lv.user_ids:
            if uid in seen:
                u = db.get(User, uid)
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name if u else 'A person'} is on two levels. A person sits on one level of a team.")
            seen.add(uid)
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(seen)))} if seen else {}
    if body.customer_id is not None and db.get(Customer, body.customer_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Customer not found")
    for u in users.values():
        contact = is_customer_contact(u)
        if body.kind == "customer" and not contact:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name} is not a customer contact. A customer team holds only people whose designation is Customer contact.")
        if body.kind == "customer" and body.customer_id is not None and u.customer_id not in (None, body.customer_id):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name} belongs to another customer.")
        if body.kind in ("wfx", "product") and (contact or u.account_type == "customer"):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name} is a customer contact. Put them on a customer team.")
    t.kind, t.customer_id = body.kind, (None if body.kind == "product" else body.customer_id)
    old = set(db.scalars(select(HierarchyTeamMember.user_id).where(HierarchyTeamMember.team_id == t.id)))
    for uid in seen:
        u = users.get(uid)
        if u is None or (u.status != "ACTIVE" and uid not in old):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be on a team")
    db.query(HierarchyTeamMember).filter(HierarchyTeamMember.team_id == t.id).delete()
    db.query(HierarchyTeamLevel).filter(HierarchyTeamLevel.team_id == t.id).delete()
    db.flush()
    rank = {uid: i for i, lv in enumerate(body.levels) for uid in lv.user_ids}
    for i, lv in enumerate(body.levels, 1):
        row = HierarchyTeamLevel(team_id=t.id, name=lv.name.strip(), position=i, is_management=lv.is_management)
        db.add(row)
        db.flush()
        for j, uid in enumerate(lv.user_ids):
            boss = lv.reports_to.get(uid)
            if boss is not None and (boss not in rank or rank[boss] >= i - 1):  # only someone on a higher level of this team
                boss = None
            db.add(HierarchyTeamMember(team_id=t.id, level_id=row.id, user_id=uid, position=j, reports_to_user_id=boss))
    db.flush()
    for p in db.scalars(select(Project).where(Project.team_id == t.id)):  # everyone on a team can open every project that uses it, also people added to the team later
        grant_access(db, p, list(seen), actor, f"added to the team {t.name}")


def _team_name_free(db: Session, name: str, ignore: uuid.UUID | None = None) -> None:
    q = select(HierarchyTeam.id).where(func.lower(HierarchyTeam.name) == name.strip().lower())
    if ignore:
        q = q.where(HierarchyTeam.id != ignore)
    if db.scalar(q):
        raise HTTPException(status.HTTP_409_CONFLICT, "Another team already has this name")


@router.get("/teams")
def list_teams(kind: Optional[str] = None, customer_id: Optional[uuid.UUID] = None, db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    q = select(HierarchyTeam).order_by(func.lower(HierarchyTeam.name))
    if kind:
        q = q.where(HierarchyTeam.kind == kind)
    if customer_id:
        q = q.where(HierarchyTeam.customer_id == customer_id)
    return {"items": [_team_out(db, t) for t in db.scalars(q)]}


def _product_guard(actor: User, *kinds: str) -> None:
    """Being on the product team gives full access, Administration included, so only an admin may shape it."""
    if "product" in kinds and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can change the product team: everyone on it gets full access")


@router.post("/teams", status_code=status.HTTP_201_CREATED)
def create_team(body: TeamIn, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    _product_guard(actor, body.kind)
    _team_name_free(db, body.name)
    t = HierarchyTeam(name=body.name.strip(), description=body.description, kind=body.kind, customer_id=body.customer_id)
    db.add(t)
    db.flush()
    _write_team(db, t, body, actor)
    write_audit(db, actor, "create", "hierarchy_team", t.id, after=_team_out(db, t))
    db.commit()
    return _team_out(db, t)


@router.put("/teams/{team_id}")
def update_team(team_id: uuid.UUID, body: TeamIn, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    t = _team_or_404(db, team_id)
    _product_guard(actor, body.kind, t.kind)
    _team_name_free(db, body.name, t.id)
    before = _team_out(db, t)
    t.name, t.description = body.name.strip(), body.description
    _write_team(db, t, body, actor)
    write_audit(db, actor, "update", "hierarchy_team", t.id, before=before, after=_team_out(db, t))
    db.commit()
    return _team_out(db, t)


@router.delete("/teams/{team_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_team(team_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    t = _team_or_404(db, team_id)
    _product_guard(actor, t.kind)
    used = db.scalars(select(Project.code).where(Project.team_id == t.id).limit(5)).all()
    if used:
        raise HTTPException(status.HTTP_409_CONFLICT, f"This team is used by {', '.join(used)}. Choose another team on those projects first.")
    write_audit(db, actor, "delete", "hierarchy_team", t.id, before=_team_out(db, t))
    db.delete(t)
    db.commit()


@project_router.get("/{project_id}/escalation")
def project_escalation(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    ensure_hierarchy_defaults(db)
    project = _project(db, user, project_id)
    return _matrix(db, project)


class MatrixStep(BaseModel):
    level_id: uuid.UUID
    user_ids: list[uuid.UUID] = Field(default=[], max_length=100)


class MatrixIn(BaseModel):
    steps: list[MatrixStep]


def write_matrix(db: Session, project: Project, steps_in: list[MatrixStep]) -> list[str]:
    """Replaces a project's matrix. Validates people, grants project access to anyone who lacks it and returns their e-mails."""
    steps = {s.id for s in db.scalars(select(EscalationLevel))}
    wanted = {uid for st in steps_in for uid in st.user_ids}
    users = {u.id: u for u in db.scalars(select(User).where(User.id.in_(wanted)))} if wanted else {}
    for st in steps_in:
        if st.level_id not in steps:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown escalation level")
    for uid in wanted:
        u = users.get(uid)
        if u is None or u.status != "ACTIVE":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be in the escalation matrix")
        if u.account_type == "customer" and u.customer_id != project.customer_id:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name} belongs to another customer")
    db.query(ProjectEscalation).filter(ProjectEscalation.project_id == project.id).delete()
    db.flush()
    for st in steps_in:
        seen: set[uuid.UUID] = set()
        for pos, uid in enumerate(st.user_ids):
            if uid in seen:
                continue
            seen.add(uid)
            db.add(ProjectEscalation(project_id=project.id, escalation_level_id=st.level_id, user_id=uid, position=pos))
    granted = [users[uid].email for uid in wanted if _grant_if_missing(db, project, users[uid])]
    db.flush()
    return granted


@project_router.put("/{project_id}/escalation")
def put_escalation(project_id: uuid.UUID, body: MatrixIn, db: Session = Depends(get_db), actor: User = Depends(require("projects:read"))):
    """Replaces the whole matrix with what the screen shows (drag, drop, remove and add all end in one save)."""
    project = _project(db, actor, project_id)
    before = {str(s["id"]): [m["id"] for m in s["members"]] for s in _matrix(db, project)["steps"]}
    granted = write_matrix(db, project, body.steps)
    after = {str(s["id"]): [m["id"] for m in s["members"]] for s in _matrix(db, project)["steps"]}
    write_audit(db, actor, "update", "project_escalation", project.id, before=before, after={**after, "access_granted_to": granted})
    db.commit()
    return {**_matrix(db, project), "access_granted_to": granted}


class AutoFillIn(BaseModel):
    replace: bool = False


@project_router.post("/{project_id}/escalation/auto-fill")
def auto_fill(project_id: uuid.UUID, body: AutoFillIn, db: Session = Depends(get_db), actor: User = Depends(require("projects:read"))):
    ensure_hierarchy_defaults(db)
    project = _project(db, actor, project_id)
    autofill_matrix(db, project, replace=body.replace)
    write_audit(db, actor, "update", "project_escalation", project.id, after={"auto_fill": True, "replace": body.replace})
    db.commit()
    return _matrix(db, project)


@project_router.get("/{project_id}/team")
def project_team(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The people on the project hierarchy, for the Plan's pick-lists. `assignable` is who the signed-in person may hand work to."""
    ensure_hierarchy_defaults(db)
    project = _project(db, user, project_id)
    team = team_users(db, project)
    lm = level_map(db, project, team)
    ok = assignable_ids(db, project, user)
    return {"team": {"id": str(project.team_id), "name": db.get(HierarchyTeam, project.team_id).name} if project.team_id and db.get(HierarchyTeam, project.team_id) else None,
            "items": [_u(u, level=lm[u.id][1] if u.id in lm else None, placed=u.id in lm, assignable=u.id in ok) for u in team]}


# ---------------------------------------------------------------------------------------------------------- task assignees
def assignees_map(db: Session, work_item_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[dict]]:
    if not work_item_ids:
        return {}
    out: dict[uuid.UUID, list[dict]] = {}
    rows = db.execute(select(WorkItemAssignee.work_item_id, WorkItemAssignee.role, User.id, User.full_name, User.email)
                      .join(User, User.id == WorkItemAssignee.user_id).where(WorkItemAssignee.work_item_id.in_(work_item_ids))
                      .order_by(WorkItemAssignee.role.desc(), func.lower(User.full_name))).all()
    for wid, role, uid, name, email in rows:
        out.setdefault(wid, []).append({"user_id": str(uid), "full_name": name, "email": email, "role": role})
    return out


def rung_rank(user: User, levels: list[HierarchyLevel]) -> int | None:
    """1 = top of the ladder. None when the person's designation is on no level."""
    rid = _rung_of(user, levels)
    return next((lv.rank for lv in levels if lv.id == rid), None) if rid else None


def assignable_ids(db: Session, project: Project, actor: User) -> set[uuid.UUID]:
    """Who this person may give work to. An Admin or the project owner: anyone placed on the hierarchy. Anyone else: only people on a lower level
    than their own (so the person above hands work down, one level at a time or several). Nobody can assign upwards or sideways."""
    from app.core import project_tree as pt

    if pt.has_tree(db, project.id):  # the tree: you give work to the people below you
        everyone = pt.people(db, project.id)
        if actor.is_admin or actor.id == project.manager_id:
            return everyone | {actor.id}
        return (pt.below(db, project.id, actor.id) | {actor.id}) if actor.id in everyone else set()
    team = team_users(db, project)
    lm = level_map(db, project, team + [actor])
    placed = [(u, lm[u.id][0]) for u in team if u.id in lm]
    if actor.is_admin or actor.id == project.manager_id:
        return {u.id for u, _ in placed}
    if actor.id not in lm:
        return set()
    mine = lm[actor.id][0]
    return {u.id for u, r in placed if r > mine} | {actor.id}  # and themselves: taking a task on is always allowed


def check_assignable(db: Session, project: Project, actor: User, user_ids: list[uuid.UUID]) -> None:
    ok = assignable_ids(db, project, actor)
    for uid in user_ids:
        if uid not in ok:
            u = db.get(User, uid)
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.full_name if u else 'This person'} cannot be assigned by you. Work goes to people on the project hierarchy at a lower level than yours.")


def _has_tree(db: Session, project: Project) -> bool:
    from app.core import project_tree as pt

    return pt.has_tree(db, project.id)


def check_on_team(db: Session, project: Project, user_ids: list[uuid.UUID]) -> None:
    team = {u.id for u in team_users(db, project)}
    for uid in user_ids:
        if uid not in team:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only people on the project team can be chosen. Add them to the team first.")


def _wi(db: Session, project: Project, wid: uuid.UUID) -> WorkItem:
    w = db.get(WorkItem, wid)
    if w is None or w.project_id != project.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Work item not found")
    return w


def _assignee_view(db: Session, project: Project, w: WorkItem, actor: User) -> dict:
    team = team_users(db, project)
    lm = level_map(db, project, team)
    ok = assignable_ids(db, project, actor)
    return {"assignees": assignees_map(db, [w.id]).get(w.id, []),
            "has_team": bool(project.team_id) or _has_tree(db, project), "team_name": (db.get(HierarchyTeam, project.team_id).name if project.team_id and db.get(HierarchyTeam, project.team_id) else None),
            "team": [_u(u, level=lm[u.id][1] if u.id in lm else None, assignable=u.id in ok) for u in team],
            "can_assign": bool(ok - {actor.id})}  # taking a task yourself does not count as handing work to others


class AssigneesIn(BaseModel):
    owner_user_id: Optional[uuid.UUID] = None
    helper_user_ids: list[uuid.UUID] = Field(default=[], max_length=50)


@project_router.get("/{project_id}/work-items/{wid}/assignees")
def get_assignees(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    ensure_hierarchy_defaults(db)
    project = _project(db, user, project_id)
    return _assignee_view(db, project, _wi(db, project, wid), user)


@project_router.put("/{project_id}/work-items/{wid}/assignees")
def put_assignees(project_id: uuid.UUID, wid: uuid.UUID, body: AssigneesIn, db: Session = Depends(get_db), actor: User = Depends(require("projects:write"))):
    project = _project(db, actor, project_id)
    w = _wi(db, project, wid)
    team = {u.id: u for u in team_users(db, project)}
    helpers = [h for h in dict.fromkeys(body.helper_user_ids) if h != body.owner_user_id]
    wanted = ([body.owner_user_id] if body.owner_user_id else []) + helpers
    check_on_team(db, project, wanted)
    current = {a["user_id"] for a in assignees_map(db, [w.id]).get(w.id, [])}
    check_assignable(db, project, actor, [u for u in wanted if str(u) not in current])  # people already on the task may stay; new ones must be below the assigner
    before = [{"user_id": a["user_id"], "role": a["role"]} for a in assignees_map(db, [w.id]).get(w.id, [])]
    previous_owner = next((a["full_name"] for a in assignees_map(db, [w.id]).get(w.id, []) if a["role"] == "owner"), None)
    db.query(WorkItemAssignee).filter(WorkItemAssignee.work_item_id == w.id).delete()
    db.flush()
    if body.owner_user_id:
        db.add(WorkItemAssignee(work_item_id=w.id, user_id=body.owner_user_id, role="owner"))
        w.owner_name = team[body.owner_user_id].full_name  # the Plan table and older screens still read the name
    elif previous_owner and w.owner_name == previous_owner:
        w.owner_name = None
    for h in helpers:
        db.add(WorkItemAssignee(work_item_id=w.id, user_id=h, role="helper"))
    db.flush()
    grant_access(db, project, wanted, actor, f"given the task '{w.title}'")
    write_audit(db, actor, "update", "work_item_assignees", w.id, before={"assignees": before},
                after={"assignees": [{"user_id": str(body.owner_user_id), "role": "owner"}] * bool(body.owner_user_id) + [{"user_id": str(h), "role": "helper"} for h in helpers]})
    db.commit()
    return _assignee_view(db, project, w, actor)


def seed_for_new_project(db: Session, project: Project, team_user_ids: list[uuid.UUID] | None = None, steps: list[MatrixStep] | None = None) -> None:
    """Called when a project is created: grants the chosen team access, then either writes the matrix the creator drew or auto-fills it from owner + team."""
    ensure_hierarchy_defaults(db)
    for uid in team_user_ids or []:
        u = db.get(User, uid)
        if u is not None and u.status == "ACTIVE" and (u.account_type != "customer" or u.customer_id == project.customer_id):
            _grant_if_missing(db, project, u)
    db.flush()
    if steps:
        write_matrix(db, project, steps)
    else:
        autofill_matrix(db, project)


