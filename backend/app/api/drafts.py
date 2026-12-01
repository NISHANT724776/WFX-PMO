"""Drafts: the customers, products, locations, departments and people an Excel upload created, waiting for someone to review and approve them."""
import re
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.core.master_rules import set_status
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
