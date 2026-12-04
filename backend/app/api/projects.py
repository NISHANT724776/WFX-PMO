"""Projects: create and edit with the Phase 7 rules, list with filters, plus the older product and site endpoints.

Rules (422 with a field-by-field error list): the customer exists and is active; the owner is an active internal or admin user; products and
locations are mapped to the customer; the primary location is one of the selected ones; go-live is not before start; grace days are whole
working days, 0 or more; the project code is made by the system and never changes. Changing the customer is blocked once the project has activity.
Every change is audited and checks the record version. Customer users only see their own customer's projects, with field rules applied.
"""
import uuid
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import AliasChoices, BaseModel, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.calendars import calendar_for_locations, ensure_default_calendar
from app.api.hierarchy import MatrixStep
from app.core import fields as fld
from app.core.audit import row_to_dict, write_audit
from app.core.deps import accessible_project_ids, ensure_project_access, get_db, require
from app.core.master_rules import check_version, next_code
from app.core.project_rules import STATUSES, has_activity, notify_owner_assigned, problems, scan
from app.models import (
    Calendar, Customer, CustomerLocation, CustomerProduct, Department, HierarchyTeam, Location, Product, Project, ProjectDepartment, ProjectLocation, ProjectProduct, ProjectSite, ProjectWorkspace,
    User, UserProjectAccess,
)
from app.schemas.common import Page
from app.schemas.master import AddProduct, AddSite, ProjectRead

router = APIRouter()
Status = Literal["DRAFT", "ACTIVE", "ON_HOLD", "CLOSED"]
_LEGACY = {"planned": "DRAFT", "draft": "DRAFT", "active": "ACTIVE", "in progress": "ACTIVE", "on hold": "ON_HOLD", "on_hold": "ON_HOLD", "hold": "ON_HOLD",
           "closed": "CLOSED", "completed": "CLOSED", "complete": "CLOSED", "done": "CLOSED"}


def _status(v):
    """The older words (Planned, Active, Completed...) still work and map onto the new status set."""
    if isinstance(v, str):
        return _LEGACY.get(v.strip().lower().replace("-", " "), v.strip().upper())
    return v


def _commit(db: Session, what: str):
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, f"{what}: duplicate value or invalid reference") from e


def _load(db: Session, user: User, project_id: uuid.UUID) -> Project:
    ensure_project_access(db, user, project_id)
    p = db.get(Project, project_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return p


def _invalid(errors: dict[str, str]) -> HTTPException:
    first = next(iter(errors.values()))
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, {"code": "validation", "message": first if len(errors) == 1 else f"{first} (and {len(errors) - 1} more)", "errors": errors})


# ---------------------------------------------------------------------------------------------------- schemas
class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    customer_id: uuid.UUID
    description: Optional[str] = Field(None, max_length=1000)
    owner_user_id: Optional[uuid.UUID] = Field(None, validation_alias=AliasChoices("owner_user_id", "manager_id"))
    product_ids: list[uuid.UUID] = []
    location_ids: list[uuid.UUID] = []
    department_ids: list[uuid.UUID] = []
    team_id: Optional[uuid.UUID] = None  # the hierarchy team (Administration -> Hierarchy)
    primary_location_id: Optional[uuid.UUID] = None
    start_date: Optional[date] = None
    go_live_date: Optional[date] = Field(None, validation_alias=AliasChoices("go_live_date", "target_go_live"))
    grace_days: int = Field(0, validation_alias=AliasChoices("grace_days", "delay_grace_days"))
    calendar_id: Optional[uuid.UUID] = None
    status: Status = "DRAFT"
    current_stage: Optional[str] = Field(None, max_length=200)
    code: Optional[str] = Field(None, min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_.\-]+$")  # only for imports and scripts: the screens never send it
    milestone_template_id: Optional[uuid.UUID] = None  # start the plan from this template's milestones
    team_user_ids: list[uuid.UUID] = Field(default=[], max_length=200)  # the project team; each person gets access to the new project
    escalation: Optional[list[MatrixStep]] = None  # the escalation matrix drawn on the form; left out = built from the owner and team
    effort_budget_md: Optional[float] = Field(None, ge=0, le=1_000_000)  # man-days sold
    hours_per_day: Optional[float] = Field(None, gt=0, le=24)  # empty = the app default

    _norm_status = field_validator("status", mode="before")(_status)


class ProjectPatch(BaseModel):
    version: Optional[int] = None  # sent by the project form (a stale one gets 409); older callers may leave it out
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    customer_id: Optional[uuid.UUID] = None
    description: Optional[str] = Field(None, max_length=1000)
    owner_user_id: Optional[uuid.UUID] = Field(None, validation_alias=AliasChoices("owner_user_id", "manager_id"))
    product_ids: Optional[list[uuid.UUID]] = None
    location_ids: Optional[list[uuid.UUID]] = None
    department_ids: Optional[list[uuid.UUID]] = None
    primary_location_id: Optional[uuid.UUID] = None
    start_date: Optional[date] = None
    go_live_date: Optional[date] = Field(None, validation_alias=AliasChoices("go_live_date", "target_go_live"))
    grace_days: Optional[int] = Field(None, validation_alias=AliasChoices("grace_days", "delay_grace_days"))
    calendar_id: Optional[uuid.UUID] = None
    team_id: Optional[uuid.UUID] = None  # the hierarchy team; its people get access to the project
    status: Optional[Status] = None
    current_stage: Optional[str] = Field(None, max_length=200)
    code: Optional[str] = None  # accepted only so that a change can be refused with a clear message
    effort_budget_md: Optional[float] = Field(None, ge=0, le=1_000_000)
    hours_per_day: Optional[float] = Field(None, gt=0, le=24)

    _norm_status = field_validator("status", mode="before")(_status)


# ---------------------------------------------------------------------------------------------------- output
HIDE_KEYS = {"owner": ["owner_user_id", "manager_id", "owner_name"], "go_live_date": ["go_live_date", "target_go_live", "days_to_go_live"], "grace_days": ["grace_days", "delay_grace_days"],
             "calendar": ["calendar_id", "calendar_name"], "start_date": ["start_date"], "status": ["status"], "name": ["name"], "needs_review": ["needs_review", "review_notes"]}


def _loc_ids(db: Session, p: Project) -> list[uuid.UUID]:
    return list(db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == p.id)))


def _dept_ids(db: Session, p: Project) -> list[uuid.UUID]:
    return list(db.scalars(select(ProjectDepartment.department_id).where(ProjectDepartment.project_id == p.id)))


def _dept_chips(db: Session, p: Project) -> list[dict]:
    ids = _dept_ids(db, p)
    if not ids:
        return []
    return [{"id": str(d.id), "code": d.code, "name": d.name} for d in db.scalars(select(Department).where(Department.id.in_(ids)).order_by(Department.name))]


def _set_departments(db: Session, p: Project, department_ids: list[uuid.UUID]) -> None:
    want = set(department_ids)
    cur = {x.department_id: x for x in db.scalars(select(ProjectDepartment).where(ProjectDepartment.project_id == p.id))}
    for did, row in cur.items():
        if did not in want:
            db.delete(row)
    for did in department_ids:
        if did not in cur:
            db.add(ProjectDepartment(project_id=p.id, department_id=did))
            cur[did] = None  # a repeated id in the list is added once


def _out(db: Session, p: Project, user: User, brief: bool = False) -> dict:
    owner = db.get(User, p.manager_id) if p.manager_id else None
    cust = db.get(Customer, p.customer_id)
    cal = db.get(Calendar, p.calendar_id) if p.calendar_id else None
    prods = [{"id": str(x.product.id), "code": x.product.code, "name": x.product.name, "color_count": len(x.product.colors), "size_count": len(x.product.sizes)} for x in p.products]
    lids = _loc_ids(db, p)
    locs = []
    if lids:
        for loc in db.scalars(select(Location).where(Location.id.in_(lids)).order_by(Location.name)):
            locs.append({"id": str(loc.id), "code": loc.code, "name": loc.name, "city": loc.city, "is_primary": loc.id == p.primary_location_id})
    out = {
        "id": str(p.id), "code": p.code, "project_code": p.code, "name": p.name, "description": p.description, "status": p.status,
        "customer_id": str(p.customer_id), "customer_name": cust.name if cust else None, "customer_code": cust.code if cust else None,
        "owner_user_id": str(p.manager_id) if p.manager_id else None, "manager_id": str(p.manager_id) if p.manager_id else None, "owner_name": owner.full_name if owner else None,
        "start_date": p.start_date.isoformat() if p.start_date else None, "go_live_date": p.target_go_live.isoformat() if p.target_go_live else None,
        "target_go_live": p.target_go_live.isoformat() if p.target_go_live else None, "grace_days": p.delay_grace_days, "delay_grace_days": p.delay_grace_days, "effort_budget_md": p.effort_budget_md, "hours_per_day": p.hours_per_day,
        "days_to_go_live": (p.target_go_live - date.today()).days if p.target_go_live else None,
        "calendar_id": str(p.calendar_id) if p.calendar_id else None, "calendar_name": cal.name if cal else None,
        "primary_location_id": str(p.primary_location_id) if p.primary_location_id else None, "current_stage": p.current_stage,
        "version": p.version, "created_by": str(p.created_by) if p.created_by else None, "needs_review": p.needs_review, "review_notes": p.review_notes,
        "product_chips": prods, "locations": locs, "departments": _dept_chips(db, p),
        "team_id": str(p.team_id) if p.team_id else None, "team_name": (db.get(HierarchyTeam, p.team_id).name if p.team_id and db.get(HierarchyTeam, p.team_id) else None),
    }
    if not brief:  # the older detail shape (link ids, nested product and site objects) that the project page still reads
        legacy = ProjectRead.model_validate(p).model_dump(mode="json")
        out["products"], out["sites"] = legacy["products"], legacy["sites"]
    modes = fld.field_modes(user, "project", p.id, p.customer_id)
    for key, mode in modes.items():
        if mode == "hidden":
            for k in HIDE_KEYS.get(key, []):
                out.pop(k, None)
    return out


# ---------------------------------------------------------------------------------------------------- validation
def _check(db: Session, user: User, p: Project | None, d: dict) -> dict:
    """Validates the final values of a project. `d` holds customer_id, owner_user_id, product_ids, location_ids, primary_location_id, dates, grace_days, calendar_id."""
    err: dict[str, str] = {}
    cust = db.get(Customer, d["customer_id"])
    if cust is None:
        err["customer_id"] = "Choose an existing customer"
    elif cust.status != "ACTIVE" and (p is None or d["customer_id"] != p.customer_id):
        err["customer_id"] = "This customer is inactive"
    owner = db.get(User, d["owner_user_id"]) if d.get("owner_user_id") else None
    if d.get("owner_user_id") and (owner is None or owner.status != "ACTIVE" or owner.account_type not in ("internal", "admin")):
        err["owner_user_id"] = "The owner must be an active internal or admin user"
    elif owner is None and p is None:
        err["owner_user_id"] = "Choose the project owner"
    pids, lids = set(d.get("product_ids") or []), set(d.get("location_ids") or [])
    if cust is not None:
        if pids:
            mapped = set(db.scalars(select(CustomerProduct.product_id).where(CustomerProduct.customer_id == cust.id, CustomerProduct.product_id.in_(pids))))
            bad = db.scalars(select(Product.name).where(Product.id.in_(pids - mapped))).all() if pids - mapped else []
            if pids - mapped:
                err["product_ids"] = f"Not mapped to {cust.name}: {', '.join(bad) if bad else 'unknown product'}"
            else:
                inactive = db.scalars(select(Product.name).where(Product.id.in_(pids), Product.status != "ACTIVE")).all()
                if inactive:
                    err["product_ids"] = f"Inactive product: {', '.join(inactive)}"
        if lids:
            mapped = set(db.scalars(select(CustomerLocation.location_id).where(CustomerLocation.customer_id == cust.id, CustomerLocation.location_id.in_(lids))))
            if lids - mapped:
                bad = db.scalars(select(Location.name).where(Location.id.in_(lids - mapped))).all()
                err["location_ids"] = f"Not mapped to {cust.name}: {', '.join(bad) if bad else 'unknown location'}"
            else:
                inactive = db.scalars(select(Location.name).where(Location.id.in_(lids), Location.status != "ACTIVE")).all()
                if inactive:
                    err["location_ids"] = f"Inactive location: {', '.join(inactive)}"
    dids = set(d.get("department_ids") or [])
    if dids:
        found = {x.id: x for x in db.scalars(select(Department).where(Department.id.in_(dids)))}
        current = set(_dept_ids(db, p)) if p is not None else set()
        if dids - set(found):
            err["department_ids"] = "Unknown department"
        else:
            inactive = [x.name for i, x in found.items() if not x.is_active and i not in current]  # a department already on the project may stay even if it was switched off later
            if inactive:
                err["department_ids"] = f"Inactive department: {', '.join(inactive)}"
    if d.get("primary_location_id") and d["primary_location_id"] not in lids:
        err["primary_location_id"] = "The primary location must be one of the selected locations"
    s, g = d.get("start_date"), d.get("go_live_date")
    if s and g and g < s:
        err["go_live_date"] = "Go-live cannot be before the start date"
    if not isinstance(d.get("grace_days"), int) or isinstance(d.get("grace_days"), bool) or d["grace_days"] < 0:
        err["grace_days"] = "Grace days must be a whole number, 0 or more"
    elif d["grace_days"] > 365:
        err["grace_days"] = "Grace days cannot be more than 365"
    if d.get("calendar_id"):
        cal = db.get(Calendar, d["calendar_id"])
        if cal is None:
            err["calendar_id"] = "Unknown calendar"
        elif cal.status != "ACTIVE" and (p is None or p.calendar_id != cal.id):
            err["calendar_id"] = "This calendar is inactive"
    if err:
        raise _invalid(err)
    return {"owner": owner, "customer": cust}


def _set_children(db: Session, p: Project, product_ids: list[uuid.UUID], location_ids: list[uuid.UUID]) -> None:
    have = {x.product_id: x for x in p.products}
    for pid, row in list(have.items()):
        if pid not in set(product_ids):
            p.products.remove(row)
    for pid in product_ids:
        if pid not in have:
            p.products.append(ProjectProduct(project_id=p.id, product_id=pid))
    cur = {x.location_id: x for x in db.scalars(select(ProjectLocation).where(ProjectLocation.project_id == p.id))}
    for lid, row in cur.items():
        if lid not in set(location_ids):
            db.delete(row)
    for lid in location_ids:
        if lid not in cur:
            db.add(ProjectLocation(project_id=p.id, location_id=lid))
    sites = {x.location_id: x for x in p.sites}
    for lid, row in list(sites.items()):
        if lid not in set(location_ids):
            p.sites.remove(row)
    for lid in location_ids:
        if lid not in sites:
            p.sites.append(ProjectSite(project_id=p.id, location_id=lid))


def _ensure_membership(db: Session, owner: User | None, project_id: uuid.UUID) -> None:
    """The owner always has full access to the project (projects.* memberships are the Phase 4 table)."""
    if owner is None or owner.is_global:
        return
    if db.get(UserProjectAccess, (owner.id, project_id)) is None:
        db.add(UserProjectAccess(user_id=owner.id, project_id=project_id, access_level="full"))
    else:
        db.get(UserProjectAccess, (owner.id, project_id)).access_level = "full"


def _snapshot(db: Session, p: Project) -> dict:
    return {**row_to_dict(p), "product_ids": sorted(str(x.product_id) for x in p.products), "location_ids": sorted(str(x) for x in _loc_ids(db, p)),
            "department_ids": sorted(str(x) for x in _dept_ids(db, p))}


# ---------------------------------------------------------------------------------------------------- routes
SORTS = {"name": lambda: func.lower(Project.name), "code": lambda: Project.code, "start_date": lambda: Project.start_date, "go_live_date": lambda: Project.target_go_live,
         "status": lambda: Project.status, "created": lambda: Project.created_at}


@router.get("")
def list_projects(
    q: str | None = None, customer_id: uuid.UUID | None = None, owner_id: uuid.UUID | None = None, status_: str | None = Query(None, alias="status"),
    start_from: date | None = None, start_to: date | None = None, go_live_from: date | None = None, go_live_to: date | None = None, needs_review: bool | None = None,
    sort: str = "created", dir: Literal["asc", "desc"] = "desc", page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db), user: User = Depends(require("projects:read")),
):
    stmt = select(Project)
    allowed = accessible_project_ids(db, user)
    if allowed is not None:  # record-level scoping enforced in the query itself
        stmt = stmt.where(Project.id.in_(allowed or {uuid.UUID(int=0)}))
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Project.name.ilike(like), Project.code.ilike(like)))
    if customer_id:
        stmt = stmt.where(Project.customer_id == customer_id)
    if owner_id:
        stmt = stmt.where(Project.manager_id == owner_id)
    if status_:
        stmt = stmt.where(Project.status == status_)
    if start_from:
        stmt = stmt.where(Project.start_date >= start_from)
    if start_to:
        stmt = stmt.where(Project.start_date <= start_to)
    if go_live_from:
        stmt = stmt.where(Project.target_go_live >= go_live_from)
    if go_live_to:
        stmt = stmt.where(Project.target_go_live <= go_live_to)
    if needs_review is not None:
        stmt = stmt.where(Project.needs_review.is_(needs_review))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    col = SORTS.get(sort, SORTS["created"])()
    rows = db.scalars(stmt.order_by(col.desc() if dir == "desc" else col.asc(), Project.id).offset((page - 1) * size).limit(size)).all()
    return {"items": [_out(db, p, user, brief=True) for p in rows], "total": total, "page": page, "size": size}


@router.get("/owners")
def eligible_owners(q: str | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Active internal and admin users who can own a project (what the owner picker lists). Customer users never see this."""
    if user.account_type == "customer":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not available for customer accounts")
    stmt = select(User).where(User.status == "ACTIVE", User.account_type.in_(("internal", "admin"))).order_by(func.lower(User.full_name))
    if q:
        stmt = stmt.where(or_(User.full_name.ilike(f"%{q}%"), User.email.ilike(f"%{q}%")))
    return {"items": [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "designation": u.designation, "account_type": u.account_type} for u in db.scalars(stmt.limit(300))]}


@router.get("/data-fix")
def data_fix_report(db: Session = Depends(get_db), user: User = Depends(require("projects:create"))):
    """Older projects that break the current rules. Nothing is changed for them: someone opens each one and fixes it (saving clears the flag)."""
    rows = db.scalars(select(Project).where(Project.needs_review.is_(True)).order_by(Project.code)).all()
    return {"count": len(rows), "items": [{"id": str(p.id), "code": p.code, "name": p.name, "customer_id": str(p.customer_id), "notes": p.review_notes} for p in rows]}


@router.post("/data-fix/rescan")
def data_fix_rescan(db: Session = Depends(get_db), user: User = Depends(require("projects:create"))):
    n = scan(db)
    write_audit(db, user, "update", "project", None, after={"rescan_flagged": n})
    db.commit()
    return {"flagged": n}


@router.get("/{project_id}")
def get_project(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    from app.core.deps import project_access_level

    out = _out(db, _load(db, user, project_id), user)
    out["my_access"] = project_access_level(db, user, project_id)  # full | view: an AM on a project not assigned to them, or someone it was shared with
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(body: ProjectIn, db: Session = Depends(get_db), user: User = Depends(require("projects:create"))):
    owner_id = body.owner_user_id or (user.id if user.account_type in ("internal", "admin") else None)  # older callers send no owner: the creator owns it
    picked = None if body.calendar_id else calendar_for_locations(db, body.primary_location_id, list(dict.fromkeys(body.location_ids)))  # the location's own holiday calendar, when it has one
    cal_id = body.calendar_id or (picked.id if picked else ensure_default_calendar(db).id)
    d = {"customer_id": body.customer_id, "owner_user_id": owner_id, "product_ids": list(dict.fromkeys(body.product_ids)), "location_ids": list(dict.fromkeys(body.location_ids)),
         "department_ids": list(dict.fromkeys(body.department_ids)), "primary_location_id": body.primary_location_id, "start_date": body.start_date, "go_live_date": body.go_live_date, "grace_days": body.grace_days, "calendar_id": cal_id}
    ctx = _check(db, user, None, d)
    code = body.code or next_code(db, Project, "PRJ")
    if db.scalar(select(Project.id).where(Project.code == code)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Project code {code} already exists")
    p = Project(code=code, name=body.name.strip(), description=body.description, customer_id=body.customer_id, manager_id=owner_id, start_date=body.start_date,
                target_go_live=body.go_live_date, delay_grace_days=body.grace_days, calendar_id=cal_id, primary_location_id=body.primary_location_id, status=body.status, effort_budget_md=body.effort_budget_md, hours_per_day=body.hours_per_day,
                created_by=user.id, current_stage=None)
    db.add(p)
    db.flush()
    _set_children(db, p, d["product_ids"], d["location_ids"])
    _set_departments(db, p, d["department_ids"])
    _ensure_membership(db, ctx["owner"], p.id)
    db.add(ProjectWorkspace(project_id=p.id))  # placeholder: Phase 8 builds the workspace on this record
    from app.api.hierarchy import seed_for_new_project
    if body.milestone_template_id:
        from app.api.milestone_templates import apply_template

        apply_template(db, p, body.milestone_template_id)
    if body.team_id:
        from app.api.hierarchy import link_team

        link_team(db, p, body.team_id)  # its people get access; the matrix is filled from it below
    seed_for_new_project(db, p, body.team_user_ids, body.escalation)  # the team gets access; the escalation matrix is the one drawn on the form, or built from the team
    if body.current_stage:
        from app.api.governance import set_stage
        set_stage(db, user, p, body.current_stage, "Set when the project was created")
    db.flush()
    db.refresh(p)
    p.needs_review, p.review_notes = False, None
    write_audit(db, user, "create", "project", p.id, after=_snapshot(db, p))
    notify_owner_assigned(p, ctx["owner"])
    _commit(db, "Project")
    return _out(db, p, user)


@router.patch("/{project_id}")
def update_project(project_id: uuid.UUID, body: ProjectPatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _load(db, user, project_id)
    if body.version is not None:
        check_version(p, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    if "code" in data and data["code"] != p.code:
        raise _invalid({"code": "The project code is generated by the system and cannot be changed"})
    before = _snapshot(db, p)
    d = {"customer_id": data.get("customer_id", p.customer_id), "owner_user_id": data.get("owner_user_id", p.manager_id),
         "product_ids": list(dict.fromkeys(data["product_ids"])) if data.get("product_ids") is not None else [x.product_id for x in p.products],
         "location_ids": list(dict.fromkeys(data["location_ids"])) if data.get("location_ids") is not None else _loc_ids(db, p),
         "department_ids": list(dict.fromkeys(data["department_ids"])) if data.get("department_ids") is not None else _dept_ids(db, p),
         "primary_location_id": data["primary_location_id"] if "primary_location_id" in data else p.primary_location_id,
         "start_date": data.get("start_date", p.start_date), "go_live_date": data.get("go_live_date", p.target_go_live),
         "grace_days": data["grace_days"] if "grace_days" in data and data["grace_days"] is not None else p.delay_grace_days, "calendar_id": data.get("calendar_id") or p.calendar_id}
    if d["customer_id"] != p.customer_id and has_activity(db, p.id):
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "has_activity", "message": "The customer cannot be changed: this project already has plan tasks, pending items or date revisions."})
    if d["customer_id"] != p.customer_id and not ("product_ids" in data or not d["product_ids"]):
        raise _invalid({"product_ids": "Products belong to the old customer. Choose the new customer's products."})
    ctx = _check(db, user, p, d)
    owner_changed = d["owner_user_id"] != p.manager_id
    for k, attr in (("name", "name"), ("description", "description"), ("customer_id", "customer_id"), ("status", "status"), ("current_stage", "current_stage")):
        if k in data and k != "current_stage":
            setattr(p, attr, data[k].strip() if isinstance(data[k], str) else data[k])
    p.manager_id, p.start_date, p.target_go_live, p.delay_grace_days, p.calendar_id, p.primary_location_id = (
        d["owner_user_id"], d["start_date"], d["go_live_date"], d["grace_days"], d["calendar_id"], d["primary_location_id"])
    if "current_stage" in data and data["current_stage"] != p.current_stage:
        p.current_stage = data["current_stage"]
    for k in ("effort_budget_md", "hours_per_day"):
        if k in data:
            setattr(p, k, data[k])
    _set_children(db, p, d["product_ids"], d["location_ids"])
    _set_departments(db, p, d["department_ids"])
    _ensure_membership(db, ctx["owner"], p.id)
    if "team_id" in data and data["team_id"] != p.team_id:  # changing the team later gives its people access, as at creation
        from app.api.hierarchy import link_team

        link_team(db, p, data["team_id"])
    p.version += 1
    db.flush()
    db.refresh(p)
    why = problems(db, p)
    p.needs_review, p.review_notes = bool(why), ("; ".join(why)[:500] if why else None)  # saving a fixed project clears its Data Fix flag
    write_audit(db, user, "update", "project", p.id, before=before, after=_snapshot(db, p))
    if owner_changed:
        notify_owner_assigned(p, ctx["owner"])
    _commit(db, "Project")
    return _out(db, p, user)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:create"))):
    p = _load(db, user, project_id)
    write_audit(db, user, "delete", "project", p.id, before=row_to_dict(p))
    db.delete(p)
    _commit(db, "project")


def _must_be_mapped(db: Session, p: Project, kind: str, target_id: uuid.UUID) -> None:
    link, col = (CustomerProduct, CustomerProduct.product_id) if kind == "product" else (CustomerLocation, CustomerLocation.location_id)
    if db.scalar(select(link.id).where(link.customer_id == p.customer_id, col == target_id)) is None:
        raise _invalid({f"{kind}_id": f"This {kind} is not mapped to the project's customer. Map it in Master management first."})


@router.post("/{project_id}/products", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def add_product(
    project_id: uuid.UUID, body: AddProduct, db: Session = Depends(get_db), user: User = Depends(require("projects:write")),
):
    p = _load(db, user, project_id)
    if db.get(Product, body.product_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown product_id")
    _must_be_mapped(db, p, "product", body.product_id)
    if any(x.product_id == body.product_id for x in p.products):
        raise HTTPException(status.HTTP_409_CONFLICT, "Product already on this project")
    p.products.append(ProjectProduct(product_id=body.product_id, go_live_date=body.go_live_date))
    write_audit(db, user, "update", "project", p.id, after={"added_product": str(body.product_id)})
    _commit(db, "project product")
    db.refresh(p)
    return p


@router.delete("/{project_id}/products/{link_id}", response_model=ProjectRead)
def remove_product(project_id: uuid.UUID, link_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _load(db, user, project_id)
    link = next((x for x in p.products if x.id == link_id), None)
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product link not found")
    p.products.remove(link)
    write_audit(db, user, "update", "project", p.id, after={"removed_product": str(link.product_id)})
    _commit(db, "project product")
    db.refresh(p)
    return p


@router.post("/{project_id}/sites", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def add_site(project_id: uuid.UUID, body: AddSite, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _load(db, user, project_id)
    if db.get(Location, body.location_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown location_id")
    _must_be_mapped(db, p, "location", body.location_id)
    if any(x.location_id == body.location_id for x in p.sites):
        raise HTTPException(status.HTTP_409_CONFLICT, "Location already on this project")
    p.sites.append(ProjectSite(location_id=body.location_id, entity_name=body.entity_name))
    if db.scalar(select(ProjectLocation.id).where(ProjectLocation.project_id == p.id, ProjectLocation.location_id == body.location_id)) is None:
        db.add(ProjectLocation(project_id=p.id, location_id=body.location_id))
    write_audit(db, user, "update", "project", p.id, after={"added_site": str(body.location_id)})
    _commit(db, "project site")
    db.refresh(p)
    return p


@router.delete("/{project_id}/sites/{site_id}", response_model=ProjectRead)
def remove_site(project_id: uuid.UUID, site_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _load(db, user, project_id)
    site = next((x for x in p.sites if x.id == site_id), None)
    if site is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Site not found")
    for row in db.scalars(select(ProjectLocation).where(ProjectLocation.project_id == p.id, ProjectLocation.location_id == site.location_id)):
        db.delete(row)
    if p.primary_location_id == site.location_id:
        p.primary_location_id = None
    p.sites.remove(site)
    write_audit(db, user, "update", "project", p.id, after={"removed_site": str(site.location_id)})
    _commit(db, "project site")
    db.refresh(p)
    return p
