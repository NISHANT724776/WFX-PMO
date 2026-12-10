import uuid
from datetime import datetime, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import passwords, sessions
from app.core.audit import row_to_dict, write_audit
from app.db.base import utcnow
from app.core.deps import get_db, require, require_account_type
from app.core.security import MIN_PASSWORD_LENGTH, hash_password
from app.models import Customer, MfaBackupCode, Project, Role, User, UserCustomerAccess, UserProjectAccess
from app.schemas.common import ORMModel, Page

router = APIRouter()


class RoleOut(ORMModel):
    id: uuid.UUID
    code: str
    name: str
    is_global_scope: bool


class UserOut(ORMModel):
    id: uuid.UUID
    email: str
    full_name: str
    is_active: bool
    role: RoleOut
    account_type: str
    designation: Optional[str] = None
    whatsapp_number: Optional[str] = None
    customer_id: Optional[uuid.UUID] = None
    is_customer_admin: bool = False
    in_product_team: bool = False  # on the product team: full access, Administration included
    is_admin: bool = False  # full access: an admin account, a full-access designation, or the product team
    product_groups: Optional[list[str]] = None  # product-wise: the product groups whose work they may change (empty = all)
    status: str = "ACTIVE"
    mfa_enabled: bool = False
    must_change_password: bool = False
    last_login_at: Optional[datetime] = None
    locked_until: Optional[datetime] = None

    @field_validator("last_login_at", "locked_until", mode="after")
    @classmethod
    def _utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        return v.replace(tzinfo=timezone.utc) if v is not None and v.tzinfo is None else v  # SQLite returns naive times; they are UTC


Status = Literal["ACTIVE", "SUSPENDED", "DEACTIVATED", "PENDING"]
AccountType = Literal["admin", "internal", "customer", "partner"]


class UserCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=150)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=200)
    role_code: Optional[str] = None  # permission set; defaults by account type
    account_type: AccountType = "internal"
    designation: Optional[str] = Field(None, max_length=60)
    whatsapp_number: Optional[str] = Field(None, max_length=40)
    customer_id: Optional[uuid.UUID] = None
    is_customer_admin: bool = False


class UserUpdate(BaseModel):
    email: Optional[EmailStr] = None
    full_name: Optional[str] = Field(None, min_length=1, max_length=150)
    is_active: Optional[bool] = None
    role_code: Optional[str] = None
    password: Optional[str] = Field(None, min_length=MIN_PASSWORD_LENGTH, max_length=200)
    account_type: Optional[AccountType] = None
    designation: Optional[str] = Field(None, max_length=60)
    whatsapp_number: Optional[str] = Field(None, max_length=40)
    customer_id: Optional[uuid.UUID] = None
    is_customer_admin: Optional[bool] = None
    status: Optional[Status] = None
    product_groups: Optional[list[str]] = None


def _wa(v):
    from app.core.whatsapp import clean_number

    try:
        return clean_number(v)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))


DEFAULT_SET = {"admin": "super_admin", "internal": "consultant", "customer": "customer_user", "partner": "consultant"}  # Team


def _check_account(db: Session, user: User) -> None:
    """Rules that must hold after any create or edit."""
    if user.account_type == "customer":
        if user.customer_id is None or db.get(Customer, user.customer_id) is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user must be linked to a customer")
    else:
        user.customer_id = None
        user.is_customer_admin = False


class ProjectAccessIn(BaseModel):
    project_ids: list[uuid.UUID]
    view_only_ids: list[uuid.UUID] = []  # a subset of project_ids that the user may open but not change


class CustomerAccessIn(BaseModel):
    customer_ids: list[uuid.UUID]
    view_only_ids: list[uuid.UUID] = []


def _role(db: Session, code: str) -> Role:
    role = db.scalar(select(Role).where(Role.code == code))
    if role is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown role: {code}")
    return role


def _may_assign(actor: User, role: Role) -> None:
    """Nobody can give a user more than they hold themselves (an Admin can give anything)."""
    if actor.is_admin:
        return
    cells = {p.code for p in role.permissions if "." in p.code}
    if not cells <= actor.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot assign a permission set that grants more than you hold")


def _password_ok(password: str, email: str, name: str) -> None:
    try:
        passwords.check(password, passwords.inputs_for(email, name))
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e


@router.get("/roles", response_model=list[RoleOut])
def list_roles(db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    return db.scalars(select(Role).order_by(Role.name)).all()


@router.get("", response_model=Page[UserOut])
def list_users(
    q: str | None = None,
    page: int = Query(1, ge=1),
    size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    _: User = Depends(require("users:read")),
):
    stmt = select(User)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(User.email.ilike(like), User.full_name.ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(User.email).offset((page - 1) * size).limit(size)).all()
    return {"items": rows, "total": total, "page": page, "size": size}


@router.post("", response_model=UserOut, status_code=status.HTTP_201_CREATED)
def create_user(body: UserCreate, db: Session = Depends(get_db), actor: User = Depends(require("users:write"))):
    if body.account_type == "admin" and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can create another Admin")
    from app.core.permissions import has_full_designation, set_for_designation
    if body.account_type == "internal" and has_full_designation(body.designation) and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This designation carries full access. Only an Admin can give it.")  # no set chosen: the designation decides (Consultant gets the Consultant set ...)

    auto = set_for_designation(body.designation) if body.account_type == "internal" or (body.account_type == "customer" and (body.designation or "").lower() == "customer contact") else None
    role = _role(db, body.role_code or auto or DEFAULT_SET[body.account_type])
    _may_assign(actor, role)
    _password_ok(body.password, body.email, body.full_name)
    if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered")
    user = User(
        email=body.email.lower(), full_name=body.full_name, password_hash=hash_password(body.password), role_id=role.id,
        account_type=body.account_type, designation=body.designation, whatsapp_number=_wa(body.whatsapp_number), customer_id=body.customer_id, is_customer_admin=body.is_customer_admin,
        must_change_password=True, password_changed_at=utcnow(),  # an admin-created account changes the password at first sign-in
    )
    _check_account(db, user)
    db.add(user)
    try:
        db.flush()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered") from e
    write_audit(db, actor, "create", "user", user.id, after=row_to_dict(user))
    db.commit()
    db.refresh(user)
    return user


@router.patch("/{user_id}", response_model=UserOut)
def update_user(
    user_id: uuid.UUID, body: UserUpdate, db: Session = Depends(get_db), actor: User = Depends(require("users:write"))
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if user.id == actor.id and (body.is_active is False or (body.status and body.status != "ACTIVE") or (body.role_code and body.role_code != actor.role.code)
                                or (body.account_type and body.account_type != actor.account_type)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "You cannot deactivate your own account or change its access")
    if body.account_type is not None and body.account_type != user.account_type and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can change an account type")
    if user.is_admin and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an Admin can edit an Admin account")
    before = row_to_dict(user)
    data = body.model_dump(exclude_unset=True)
    from app.core.permissions import has_full_designation
    if "designation" in data and has_full_designation(data["designation"]) and not has_full_designation(user.designation) and not actor.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This designation carries full access. Only an Admin can give it.")
    if "product_groups" in data:
        data["product_groups"] = sorted({g.strip().upper() for g in (data["product_groups"] or []) if g and g.strip()}) or None
    if "email" in data:
        data["email"] = data["email"].lower()
        if db.scalar(select(User.id).where(func.lower(User.email) == data["email"], User.id != user.id)):
            raise HTTPException(status.HTTP_409_CONFLICT, "Email already registered")
    if "designation" in data and "role_code" not in data and data["designation"] != user.designation and user.account_type == "internal" and user.id != actor.id:
        from app.core.permissions import set_for_designation

        if (code := set_for_designation(data["designation"])) and code != "customer_user":
            data["role_code"] = code  # a new designation brings its permission set; choosing a set afterwards overrides it for this person
    if "role_code" in data:
        new_role = _role(db, data.pop("role_code"))
        _may_assign(actor, new_role)
        user.role_id = new_role.id
    ended = 0
    if "password" in data:
        pw = data.pop("password")
        _password_ok(pw, data.get("email", user.email), data.get("full_name", user.full_name))
        user.password_hash = hash_password(pw)
        user.password_changed_at, user.must_change_password = utcnow(), True  # set by an Admin: the person picks their own at next sign-in
        ended += sessions.revoke_all(db, user.id, "password")
    if "whatsapp_number" in data:
        data["whatsapp_number"] = _wa(data["whatsapp_number"])
    for k, v in data.items():
        setattr(user, k, v)
    if user.status != "ACTIVE":  # suspended, deactivated or pending: signed out everywhere at once
        ended += sessions.revoke_all(db, user.id, "suspended")
    _check_account(db, user)
    write_audit(db, actor, "update", "user", user.id, before=before, after=row_to_dict(user))
    db.commit()
    db.refresh(user)
    return user


@router.get("/{user_id}/project-access", response_model=list[uuid.UUID])
def get_project_access(user_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    rows = db.scalars(select(UserProjectAccess.project_id).where(UserProjectAccess.user_id == user_id)).all()
    return list(rows)


@router.put("/{user_id}/project-access", response_model=list[uuid.UUID])
def set_project_access(
    user_id: uuid.UUID, body: ProjectAccessIn, db: Session = Depends(get_db), actor: User = Depends(require("users:write"))
):
    if db.get(User, user_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    ids = set(body.project_ids)
    found = set(db.scalars(select(Project.id).where(Project.id.in_(ids))).all()) if ids else set()
    if found != ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "One or more project ids do not exist")
    old = set(db.scalars(select(UserProjectAccess.project_id).where(UserProjectAccess.user_id == user_id)).all())
    db.query(UserProjectAccess).filter(UserProjectAccess.user_id == user_id).delete()
    view_only = set(body.view_only_ids)
    if not view_only <= ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "view_only_ids must be projects in project_ids")
    for pid in ids:
        db.add(UserProjectAccess(user_id=user_id, project_id=pid, access_level="view" if pid in view_only else "full"))
    write_audit(
        db, actor, "update", "user_project_access", user_id,
        before={"project_ids": sorted(map(str, old))}, after={"project_ids": sorted(map(str, ids)), "view_only": sorted(map(str, view_only))},
    )
    db.commit()
    return sorted(ids)


@router.get("/{user_id}/access")
def get_access(user_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    """Everything that decides which projects a user can open, and how."""
    if db.get(User, user_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    projects = db.execute(select(UserProjectAccess.project_id, UserProjectAccess.access_level).where(UserProjectAccess.user_id == user_id)).all()
    customers = db.execute(select(UserCustomerAccess.customer_id, UserCustomerAccess.access_level).where(UserCustomerAccess.user_id == user_id)).all()
    return {"projects": [{"id": str(p), "access_level": a} for p, a in projects], "customers": [{"id": str(c), "access_level": a} for c, a in customers]}


@router.put("/{user_id}/customer-access")
def set_customer_access(user_id: uuid.UUID, body: CustomerAccessIn, db: Session = Depends(get_db), actor: User = Depends(require("users:write"))):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if user.account_type == "customer":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer user belongs to one customer; change their customer instead")
    ids = set(body.customer_ids)
    found = set(db.scalars(select(Customer.id).where(Customer.id.in_(ids))).all()) if ids else set()
    if found != ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "One or more customers do not exist")
    view_only = set(body.view_only_ids)
    if not view_only <= ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "view_only_ids must be customers in customer_ids")
    old = set(db.scalars(select(UserCustomerAccess.customer_id).where(UserCustomerAccess.user_id == user_id)).all())
    db.query(UserCustomerAccess).filter(UserCustomerAccess.user_id == user_id).delete()
    for cid in ids:
        db.add(UserCustomerAccess(user_id=user_id, customer_id=cid, access_level="view" if cid in view_only else "full"))
    write_audit(db, actor, "update", "user_customer_access", user_id, before={"customer_ids": sorted(map(str, old))},
                after={"customer_ids": sorted(map(str, ids)), "view_only": sorted(map(str, view_only))})
    db.commit()
    return sorted(ids)


# ---------------------------------------------------------------------------------------------- Admin tools for another person's sign-in
@router.post("/{user_id}/reset-link")
def admin_reset_link(user_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(require_account_type("admin"))):
    """A one-time password-reset link the Admin can pass on (works without e-mail). Valid for 30 minutes, single use."""
    from app.api.auth import _reset_url, make_reset_token

    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    if user.status == "DEACTIVATED":
        raise HTTPException(status.HTTP_409_CONFLICT, "Activate the account first.")
    plain, row = make_reset_token(db, user, created_by=actor.id)
    write_audit(db, actor, "reset_link_created", "user", user.id)
    db.commit()
    return {"url": _reset_url(plain), "expires_at": row.expires_at}


@router.post("/{user_id}/mfa/reset")
def admin_mfa_reset(user_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(require_account_type("admin"))):
    """Turns a person's MFA off (lost phone). They sign in with their password and can set it up again. Audited."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "User not found")
    user.mfa_enabled, user.mfa_secret = False, None
    for old in db.scalars(select(MfaBackupCode).where(MfaBackupCode.user_id == user.id)):
        db.delete(old)
    ended = sessions.revoke_all(db, user.id, "admin")
    write_audit(db, actor, "mfa_reset", "user", user.id, after={"by": str(actor.id), "sessions_ended": ended})
    db.commit()
    return {"ok": True, "sessions_ended": ended}
