"""Drafts: the customers, products, locations, departments and people an Excel upload created, waiting for someone to review and approve them."""
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.core.master_rules import set_status
from app.db.base import Base
from app.models import Customer, Department, Location, Product, User

router = APIRouter()
KINDS = {"customers": Customer, "products": Product, "locations": Location, "departments": Department}
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FAKE = ("@replace-me.example", "@placeholder.invalid", "needs-email")


def _fake(email: str | None) -> bool:
    return not email or not EMAIL.match(email) or any(x in email for x in FAKE)


@router.get("")
def list_drafts(db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    out: dict = {}
    for kind, model in KINDS.items():
        out[kind] = [{"id": str(o.id), "code": o.code, "name": o.name} for o in db.scalars(select(model).where(model.status == "DRAFT").order_by(model.name))]
    out["people"] = [{"id": str(u.id), "name": u.full_name, "email": u.email, "account_type": u.account_type, "designation": u.designation, "needs_email": _fake(u.email)}
                     for u in db.scalars(select(User).where(User.status == "PENDING").order_by(User.full_name))]
    out["total"] = sum(len(v) for v in out.values())
    return out


class ApproveIn(BaseModel):
    email: str | None = None  # a person from a tracker has a placeholder e-mail: the real one is entered here


@router.post("/{kind}/{rid}/approve")
def approve(kind: str, rid: uuid.UUID, body: ApproveIn | None = None, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    if kind == "people":
        if "users.manage" not in user.permission_codes and not user.is_admin:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: users.manage")
        u = db.get(User, rid)
        if u is None or u.status != "PENDING":
            raise HTTPException(status.HTTP_404_NOT_FOUND, "This person is not waiting for approval")
        email = ((body.email if body else None) or u.email or "").strip().lower()
        if _fake(email):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Enter {u.full_name}'s real e-mail address to approve them")
        if email != u.email and db.scalar(select(User.id).where(User.email == email)):
            raise HTTPException(status.HTTP_409_CONFLICT, "Another user already has this e-mail address")
        u.email, u.status, u.must_change_password = email, "ACTIVE", True
        write_audit(db, user, "approve", "user", u.id, after={"email": email})
        db.commit()
        return {"id": str(u.id), "status": u.status, "email": u.email}
    model = KINDS.get(kind)
    if model is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown kind")
    o = db.get(model, rid)
    if o is None or o.status != "DRAFT":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This record is not a draft")
    set_status(o, "ACTIVE")
    write_audit(db, user, "approve", kind[:-1], o.id, after={"name": o.name})
    db.commit()
    return {"id": str(o.id), "status": o.status}


@router.post("/{kind}/approve-all")
def approve_all(kind: str, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    model = KINDS.get(kind)
    if model is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown kind (people are approved one by one: each needs a real e-mail)")
    n = 0
    for o in db.scalars(select(model).where(model.status == "DRAFT")):
        set_status(o, "ACTIVE")
        write_audit(db, user, "approve", kind[:-1], o.id, after={"name": o.name})
        n += 1
    db.commit()
    return {"approved": n}


@router.get("/options/{kind}")
def options(kind: str, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    """The approved records a draft can be mapped onto."""
    if kind == "people":
        return {"items": [{"id": str(u.id), "code": u.email, "name": u.full_name} for u in db.scalars(select(User).where(User.status == "ACTIVE").order_by(User.full_name))]}
    model = KINDS.get(kind)
    if model is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown kind")
    return {"items": [{"id": str(o.id), "code": o.code, "name": o.name} for o in db.scalars(select(model).where(model.status == "ACTIVE").order_by(model.name))]}


class MapIn(BaseModel):
    target_id: uuid.UUID


def repoint(db: Session, model, src_id: uuid.UUID, dst_id: uuid.UUID) -> int:
    """Every row that points at `src_id` is pointed at `dst_id` instead. A row that would then be a duplicate (the same person twice on a task, the same product twice
    on a project) is dropped instead of moved. Returns how many rows moved."""
    moved = 0
    tbl = model.__table__
    for t in Base.metadata.sorted_tables:
        if t.name in ("audit_logs",):
            continue
        for fk in list(t.foreign_keys):
            if fk.column.table is not tbl or fk.parent.table is not t:
                continue
            col = fk.parent
            pks = list(t.primary_key.columns)
            rows = db.execute(select(*pks).where(col == src_id)).all()
            for r in rows:
                cond = [c == v for c, v in zip(pks, r)]
                try:
                    with db.begin_nested():
                        db.execute(update(t).where(*cond).values({col.key: dst_id}))
                    moved += 1
                except IntegrityError:
                    db.execute(delete(t).where(*cond))
    return moved


@router.post("/{kind}/{rid}/map")
def map_to_existing(kind: str, rid: uuid.UUID, body: MapIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    """The draft is the same thing as an approved record that already exists: everything that used the draft now uses the existing one, and the draft goes away."""
    if kind == "people":
        if "users.manage" not in user.permission_codes and not user.is_admin:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: users.manage")
        model, label = User, "person"
        src, dst = db.get(User, rid), db.get(User, body.target_id)
        ok = src is not None and src.status == "PENDING" and dst is not None and dst.status == "ACTIVE"
    else:
        model, label = KINDS.get(kind), kind[:-1]
        if model is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown kind")
        src, dst = db.get(model, rid), db.get(model, body.target_id)
        ok = src is not None and src.status == "DRAFT" and dst is not None and dst.status == "ACTIVE"
    if not ok or src.id == dst.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Choose an approved {label} to map this draft onto")
    name = getattr(src, "full_name", None) or src.name
    moved = repoint(db, model, src.id, dst.id)
    db.flush()
    db.delete(src)
    write_audit(db, user, "map", label, dst.id, after={"draft": name, "onto": getattr(dst, "full_name", None) or dst.name, "rows_moved": moved})
    db.commit()
    return {"mapped": True, "rows_moved": moved}
