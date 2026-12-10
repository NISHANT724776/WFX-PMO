"""Master management: Customers, Products (with colors, sizes, variants) and Locations, plus customer <-> product / location mapping.

Rules: only Admin and holders of masters.create / masters.edit write; customer users see only their own customer (with field rules);
duplicate mappings are 409; unmapping or deactivating something an active project uses is 409 with the blocking projects;
every write checks the record version (409 on conflict) and is audited.
"""
import re
import uuid
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core import fields as fld
from app.core.audit import row_to_dict, write_audit
from app.core.countries import flag
from app.core.deps import current_user, get_db, require
from app.core.master_rules import blocking_projects, check_version, next_code, refuse_if_in_use, set_status
from app.models import (
    Calendar, Country, Customer, CustomerLocation, CustomerProduct, HierarchyTeam, Location, Product, ProductColor, ProductSize, ProductVariant, Project, User,
)

customers_router = APIRouter()
products_router = APIRouter()
locations_router = APIRouter()
countries_router = APIRouter()

PLACEHOLDER = "@placeholder.invalid"
Status = Literal["ACTIVE", "INACTIVE", "DRAFT"]


def _unprocessable(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


def _commit(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, f"{what}: a record with the same value already exists") from e


def _country(db: Session, cid: uuid.UUID | None) -> Country | None:
    if cid is None:
        return None
    c = db.get(Country, cid)
    if c is None:
        raise _unprocessable("Unknown country")
    return c


def _order(model, sort: str, direction: str, allowed: dict):
    col = allowed.get(sort, allowed["name"])
    return (col.desc() if direction == "desc" else col.asc(), model.id)


@countries_router.get("")
def list_countries(q: str | None = None, db: Session = Depends(get_db), _: User = Depends(current_user)):
    stmt = select(Country).order_by(Country.name)
    if q:
        stmt = stmt.where(or_(Country.name.ilike(f"%{q}%"), Country.code.ilike(f"{q}%")))
    return {"items": [{"id": str(c.id), "code": c.code, "name": c.name, "flag": flag(c.code)} for c in db.scalars(stmt)]}


# ===================================================================================================== customers
CUSTOMER_TYPES = ["Textile / Fabric", "Apparel", "Vertical", "Sourcing", "Apparel Manufacturing", "Brands", "Home Furnishings"]


def _clean_type(v: str | None) -> str | None:
    v = (v or "").strip()
    if not v:
        return None
    for t in CUSTOMER_TYPES:
        if t.lower() == v.lower():
            return t
    raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Customer type must be one of: {', '.join(CUSTOMER_TYPES)}")


def _clean_emails(emails: list | None, primary: str | None) -> list[str]:
    """Extra notification addresses: lower-case, no repeats, never the primary contact again, never a placeholder."""
    out: list[str] = []
    for e in emails or []:
        e = str(e).strip().lower()
        if e.endswith(PLACEHOLDER):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Enter real e-mail addresses")
        if e and e != (primary or "").lower() and e not in out:
            out.append(e)
    if len(out) > 20:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A customer can have at most 20 extra notification e-mails")
    return out


def _wa_clean(v):
    from app.core.whatsapp import clean_number

    try:
        return clean_number(v)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))


class CustomerIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    customer_type: Optional[str] = Field(None, max_length=40)
    notification_emails: list[EmailStr] = Field(default=[], max_length=40)
    contact_email: Optional[EmailStr] = None  # optional: customers are set up without contact details
    country_id: Optional[uuid.UUID] = None
    country_ids: Optional[list[uuid.UUID]] = Field(None, max_length=60)
    contact_name: Optional[str] = Field(None, max_length=150)
    phone: Optional[str] = Field(None, max_length=40)
    whatsapp_number: Optional[str] = Field(None, max_length=40)
    code: Optional[str] = Field(None, min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_.\-]+$")  # only for imports and scripts; normally automatic
    engagement: Optional[str] = None  # implementation | support | on_hold | drop
    support_type: Optional[str] = None  # straight | low | med | high | complex
    report_priority: Optional[str] = None  # low | med | high | on_hold


class CustomerPatch(BaseModel):
    version: int
    customer_type: Optional[str] = Field(None, max_length=40)
    notification_emails: Optional[list[EmailStr]] = Field(None, max_length=40)
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    contact_email: Optional[EmailStr] = None
    country_id: Optional[uuid.UUID] = None
    country_ids: Optional[list[uuid.UUID]] = Field(None, max_length=60)
    contact_name: Optional[str] = Field(None, max_length=150)
    phone: Optional[str] = Field(None, max_length=40)
    whatsapp_number: Optional[str] = Field(None, max_length=40)
    status: Optional[Status] = None
    wfx_team_id: Optional[uuid.UUID] = None
    customer_team_id: Optional[uuid.UUID] = None
    engagement: Optional[str] = None
    support_type: Optional[str] = None
    report_priority: Optional[str] = None


def _support_tags(c: Customer, data: dict) -> None:
    """Implementation or support, the support type and the report priority, set with the customer itself."""
    from app.models.support import ENGAGEMENTS, REPORT_PRIORITIES, SUPPORT_TYPES

    for k, allowed, what in (("engagement", ENGAGEMENTS, "Implementation, Support, On hold or Drop"), ("support_type", SUPPORT_TYPES, "a support type"),
                             ("report_priority", REPORT_PRIORITIES, "a report priority")):
        if k in data:
            v = data[k] or None
            if v and v not in allowed:
                raise _unprocessable(f"Pick {what}")
            setattr(c, k, v)


def _cust_reader(user: User = Depends(current_user)) -> User:
    if user.account_type == "customer":
        return user  # sees only their own record, enforced below
    if "masters.view" not in user.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing permission: masters.view")
    return user


def _counts(db: Session, model, col, ids: list) -> dict:
    return dict(db.execute(select(col, func.count()).where(col.in_(ids)).group_by(col)).all()) if ids else {}


def _countries_of(db: Session, c: Customer) -> list[Country]:
    ids = [uuid.UUID(str(i)) for i in (c.country_ids or ([c.country_id] if c.country_id else []))]
    found = {x.id: x for x in db.execute(select(Country).where(Country.id.in_(ids))).scalars()} if ids else {}
    return [found[i] for i in ids if i in found]


def _set_countries(db: Session, c: Customer, ids: list[uuid.UUID] | None) -> None:
    """Every country the customer works in. The first is kept in country_id and the text column, so older code and filters keep working."""
    uniq = list(dict.fromkeys(ids or []))
    rows = [_country(db, i) for i in uniq]
    c.country_ids = [str(i) for i in uniq]
    c.country_id = uniq[0] if uniq else None
    c.country = ", ".join(r.name for r in rows if r) or None


def _cust_out(db: Session, c: Customer, user: User, counts: dict | None = None) -> dict:
    countries = _countries_of(db, c)
    country = countries[0] if countries else None
    n = counts or {}
    out = {
        "id": str(c.id), "code": c.code, "name": c.name, "country_id": str(c.country_id) if c.country_id else None, "country": ", ".join(x.name for x in countries) or c.country,
        "country_ids": [str(x.id) for x in countries], "countries": [{"id": str(x.id), "name": x.name, "code": x.code, "flag": flag(x.code)} for x in countries],
        "country_code": country.code if country else None, "flag": flag(country.code) if country else "", "contact_name": c.contact_name, "contact_email": c.contact_email,
        "customer_type": c.customer_type, "notification_emails": list(c.notification_emails or []),
        "engagement": c.engagement, "support_type": c.support_type, "report_priority": c.report_priority,
        "wfx_team_id": str(c.wfx_team_id) if c.wfx_team_id else None, "customer_team_id": str(c.customer_team_id) if c.customer_team_id else None,
        "email_missing": not (c.contact_email or "") or (c.contact_email or "").endswith(PLACEHOLDER), "phone": c.phone, "whatsapp_number": c.whatsapp_number, "status": c.status, "is_active": c.is_active, "version": c.version,
        "product_count": n.get("p", db.scalar(select(func.count()).select_from(CustomerProduct).where(CustomerProduct.customer_id == c.id))),
        "location_count": n.get("l", db.scalar(select(func.count()).select_from(CustomerLocation).where(CustomerLocation.customer_id == c.id))),
        "user_count": n.get("u", db.scalar(select(func.count()).select_from(User).where(User.customer_id == c.id))),
        "project_count": n.get("j", db.scalar(select(func.count()).select_from(Project).where(Project.customer_id == c.id))),
    }
    modes = fld.field_modes(user, "customer", None, c.id)
    hidden = {k for k, m in modes.items() if m == "hidden"}
    if hidden:
        if "country" in hidden:
            hidden |= {"country_id", "country_code", "flag"}
        if "contact_email" in hidden:
            hidden.add("email_missing")
        out = {k: v for k, v in out.items() if k not in hidden}
    out["field_modes"] = modes
    return out


def _cust_or_404(db: Session, user: User, cid: uuid.UUID) -> Customer:
    c = db.get(Customer, cid)
    if c is None or (user.account_type == "customer" and user.customer_id != cid):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Customer not found")  # not 403: a customer user must not learn that others exist
    return c


@customers_router.get("/types")
def customer_types(_: User = Depends(current_user)):
    return {"items": CUSTOMER_TYPES}


@customers_router.get("")
def list_customers(
    q: str | None = None, customer_type: str | None = None, status_: Optional[Status] = Query(None, alias="status"), country_id: Optional[uuid.UUID] = None, is_active: Optional[bool] = None,
    sort: str = "name", dir: Literal["asc", "desc"] = "asc", page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db), user: User = Depends(_cust_reader),
):
    stmt = select(Customer)
    if user.account_type == "customer":
        stmt = stmt.where(Customer.id == user.customer_id)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Customer.code.ilike(like), Customer.name.ilike(like), Customer.contact_email.ilike(like), Customer.contact_name.ilike(like)))
    if customer_type:
        stmt = stmt.where(Customer.customer_type == customer_type)
    if status_:
        stmt = stmt.where(Customer.status == status_)
    if is_active is not None:
        stmt = stmt.where(Customer.is_active == is_active)
    if country_id:
        stmt = stmt.where(or_(Customer.country_id == country_id, cast(Customer.country_ids, String).like(f"%{country_id}%")))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    allowed = {"name": func.lower(Customer.name), "code": Customer.code, "created": Customer.created_at, "status": Customer.status, "country": Customer.country}
    rows = db.scalars(stmt.order_by(*_order(Customer, sort, dir, allowed)).offset((page - 1) * size).limit(size)).all()
    ids = [r.id for r in rows]
    p = _counts(db, CustomerProduct, CustomerProduct.customer_id, ids)
    l = _counts(db, CustomerLocation, CustomerLocation.customer_id, ids)
    u = _counts(db, User, User.customer_id, ids)
    j = _counts(db, Project, Project.customer_id, ids)
    return {"items": [_cust_out(db, r, user, {"p": p.get(r.id, 0), "l": l.get(r.id, 0), "u": u.get(r.id, 0), "j": j.get(r.id, 0)}) for r in rows], "total": total, "page": page, "size": size}


@customers_router.get("/{customer_id}")
def get_customer(customer_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(_cust_reader)):
    return _cust_out(db, _cust_or_404(db, user, customer_id), user)


def _email_taken(db: Session, email: str, exclude: uuid.UUID | None = None) -> bool:
    stmt = select(Customer.id).where(func.lower(Customer.contact_email) == email.lower())
    if exclude:
        stmt = stmt.where(Customer.id != exclude)
    return db.scalar(stmt) is not None


@customers_router.post("", status_code=status.HTTP_201_CREATED)
def create_customer(body: CustomerIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    email = str(body.contact_email).strip().lower() if body.contact_email else None
    if email and email.endswith(PLACEHOLDER):
        raise _unprocessable("Enter a real contact e-mail address")
    if email and _email_taken(db, email):
        raise _unprocessable("Another customer already uses this contact e-mail")
    code = body.code or next_code(db, Customer, "CUS")
    if db.scalar(select(Customer.id).where(Customer.code == code)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Customer code {code} already exists")
    c = Customer(code=code, name=body.name.strip(), contact_name=body.contact_name, contact_email=email, phone=body.phone, whatsapp_number=_wa_clean(body.whatsapp_number),
                 customer_type=_clean_type(body.customer_type), notification_emails=_clean_emails(body.notification_emails, email))
    _set_countries(db, c, body.country_ids if body.country_ids is not None else ([body.country_id] if body.country_id else []))
    _support_tags(c, body.model_dump(include={"engagement", "support_type", "report_priority"}))
    db.add(c)
    db.flush()
    write_audit(db, user, "create", "customer", c.id, after=row_to_dict(c))
    _commit(db, "Customer")
    return _cust_out(db, c, user)


@customers_router.patch("/{customer_id}")
def update_customer(customer_id: uuid.UUID, body: CustomerPatch, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    c = _cust_or_404(db, user, customer_id)
    check_version(c, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    alias = {"country_id": "country", "country_ids": "country"}
    fld.check_writable({alias.get(k, k): v for k, v in data.items()}, fld.field_modes(user, "customer", None, c.id))
    before = row_to_dict(c)
    if "contact_email" in data:
        email = str(data["contact_email"]).strip().lower() if data["contact_email"] else None
        if email and email.endswith(PLACEHOLDER):
            raise _unprocessable("Enter a real contact e-mail address")
        if email and _email_taken(db, email, c.id):
            raise _unprocessable("Another customer already uses this contact e-mail")
        c.contact_email = email
    for k, kind in (("wfx_team_id", "wfx"), ("customer_team_id", "customer")):  # the teams are made in the Hierarchy master; here they are only picked
        if k in data:
            tid = data[k]
            if tid is not None:
                t = db.get(HierarchyTeam, tid)
                if t is None or t.kind != kind or (kind == "customer" and t.customer_id not in (None, c.id)):
                    raise _unprocessable("Choose a " + ("WFX" if kind == "wfx" else "customer") + " team from the Hierarchy master")
            setattr(c, k, tid)
    if "customer_type" in data:
        c.customer_type = _clean_type(data["customer_type"])
    _support_tags(c, data)
    if "notification_emails" in data or "contact_email" in data:
        c.notification_emails = _clean_emails(data["notification_emails"] if "notification_emails" in data else c.notification_emails, c.contact_email)
    if "country_ids" in data or "country_id" in data:
        _set_countries(db, c, data["country_ids"] if data.get("country_ids") is not None else ([data["country_id"]] if data.get("country_id") else []))
    if "whatsapp_number" in data:
        c.whatsapp_number = _wa_clean(data["whatsapp_number"])
    for k in ("name", "contact_name", "phone"):
        if k in data:
            setattr(c, k, data[k].strip() if isinstance(data[k], str) else data[k])
    if "status" in data and data["status"] != c.status:
        if data["status"] == "INACTIVE":
            refuse_if_in_use(db, "customer", c.id, "deactivate this customer")
        set_status(c, data["status"])
    c.version += 1
    write_audit(db, user, "update", "customer", c.id, before=before, after=row_to_dict(c))
    _commit(db, "Customer")
    return _cust_out(db, c, user)


# ---- customer <-> product / location mapping (bulk) ----
class IdList(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


def _map_list(db: Session, customer_id: uuid.UUID, user: User, link, other, other_col, kind: str) -> dict:
    c = _cust_or_404(db, user, customer_id)
    rows = db.execute(select(other).join(link, other_col == other.id).where(link.customer_id == c.id).order_by(func.lower(other.name))).scalars().all()
    return {"items": [_product_row(db, r) if kind == "product" else _location_row(db, r) for r in rows]}


def _map_add(db: Session, user: User, customer_id: uuid.UUID, body: IdList, link, other, col: str, kind: str) -> dict:
    c = _cust_or_404(db, user, customer_id)
    want = set(body.ids)
    found = set(db.scalars(select(other.id).where(other.id.in_(want))))
    if found != want:
        raise _unprocessable(f"Unknown {kind} in the list")
    inactive = db.scalars(select(other.name).where(other.id.in_(want), other.status != "ACTIVE")).all()
    if inactive:
        raise _unprocessable(f"{inactive[0]} is inactive and cannot be mapped")
    have = set(db.scalars(select(getattr(link, col)).where(link.customer_id == c.id, getattr(link, col).in_(want))))
    if have:
        names = db.scalars(select(other.name).where(other.id.in_(have))).all()
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "already_mapped", "message": f"Already mapped to {c.name}: {', '.join(names)}", "ids": [str(i) for i in have]})
    for i in want:
        db.add(link(customer_id=c.id, **{col: i}))
    write_audit(db, user, "map", "customer", c.id, after={kind + "s": sorted(str(i) for i in want)})
    _commit(db, "Mapping")
    return {"mapped": len(want)}


def _map_remove(db: Session, user: User, customer_id: uuid.UUID, body: IdList, link, col: str, kind: str) -> dict:
    c = _cust_or_404(db, user, customer_id)
    want = set(body.ids)
    rows = db.scalars(select(link).where(link.customer_id == c.id, getattr(link, col).in_(want))).all()
    if len(rows) != len(want):
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Some of these are not mapped to {c.name}")
    blocking: dict[str, dict] = {}
    for r in rows:
        for b in blocking_projects(db, kind, getattr(r, col), c.id):
            blocking[b["id"]] = b
    if blocking:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "in_use", "message": f"Cannot unmap: used by {len(blocking)} active project(s) of this customer.", "blocking_projects": list(blocking.values())})
    for r in rows:
        db.delete(r)
    write_audit(db, user, "unmap", "customer", c.id, before={kind + "s": sorted(str(i) for i in want)})
    _commit(db, "Mapping")
    return {"unmapped": len(rows)}


@customers_router.get("/{customer_id}/products")
def customer_products(customer_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(_cust_reader)):
    return _map_list(db, customer_id, user, CustomerProduct, Product, CustomerProduct.product_id, "product")


@customers_router.post("/{customer_id}/products", status_code=status.HTTP_201_CREATED)
def map_products(customer_id: uuid.UUID, body: IdList, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    return _map_add(db, user, customer_id, body, CustomerProduct, Product, "product_id", "product")


@customers_router.post("/{customer_id}/products/unmap")
def unmap_products(customer_id: uuid.UUID, body: IdList, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    return _map_remove(db, user, customer_id, body, CustomerProduct, "product_id", "product")


@customers_router.get("/{customer_id}/locations")
def customer_locations(customer_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(_cust_reader)):
    return _map_list(db, customer_id, user, CustomerLocation, Location, CustomerLocation.location_id, "location")


@customers_router.post("/{customer_id}/locations", status_code=status.HTTP_201_CREATED)
def map_locations(customer_id: uuid.UUID, body: IdList, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    return _map_add(db, user, customer_id, body, CustomerLocation, Location, "location_id", "location")


@customers_router.post("/{customer_id}/locations/unmap")
def unmap_locations(customer_id: uuid.UUID, body: IdList, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    return _map_remove(db, user, customer_id, body, CustomerLocation, "location_id", "location")


@customers_router.get("/{customer_id}/users")
def customer_users(customer_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("users.view"))):
    _cust_or_404(db, user, customer_id)
    rows = db.scalars(select(User).where(User.customer_id == customer_id).order_by(func.lower(User.full_name))).all()
    return {"items": [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "status": u.status, "is_customer_admin": u.is_customer_admin, "designation": u.designation} for u in rows]}


@customers_router.get("/{customer_id}/projects")
def customer_projects(customer_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects.view"))):
    _cust_or_404(db, user, customer_id)
    rows = db.scalars(select(Project).where(Project.customer_id == customer_id).order_by(Project.code)).all()
    return {"items": [{"id": str(p.id), "code": p.code, "name": p.name, "status": p.status} for p in rows]}


# ===================================================================================================== products
class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    vendor: Optional[str] = Field(None, max_length=120)
    details: Optional[str] = Field(None, max_length=4000)
    description: Optional[str] = Field(None, max_length=500)
    category: Optional[str] = Field(None, max_length=100)
    code: Optional[str] = Field(None, min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_.\-]+$")


class ProductPatch(BaseModel):
    version: int
    vendor: Optional[str] = Field(None, max_length=120)
    details: Optional[str] = Field(None, max_length=4000)
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=500)
    category: Optional[str] = Field(None, max_length=100)
    status: Optional[Status] = None


def _product_row(db: Session, p: Product, extra: dict | None = None) -> dict:
    out = {"id": str(p.id), "code": p.code, "product_code": p.code, "name": p.name, "description": p.description, "category": p.category, "vendor": p.vendor, "details": p.details, "status": p.status, "is_active": p.is_active,
           "version": p.version, "color_count": len(p.colors), "size_count": len(p.sizes)}
    out["customer_count"] = (extra or {}).get("c", db.scalar(select(func.count()).select_from(CustomerProduct).where(CustomerProduct.product_id == p.id)))
    return out


def _product_or_404(db: Session, pid: uuid.UUID) -> Product:
    p = db.get(Product, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Product not found")
    return p


@products_router.get("")
def list_products(
    q: str | None = None, status_: Optional[Status] = Query(None, alias="status"), category: str | None = None, is_active: Optional[bool] = None,
    sort: str = "name", dir: Literal["asc", "desc"] = "asc", page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db), _: User = Depends(require("masters.view")),
):
    stmt = select(Product)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Product.code.ilike(like), Product.name.ilike(like), Product.category.ilike(like)))
    if status_:
        stmt = stmt.where(Product.status == status_)
    if is_active is not None:
        stmt = stmt.where(Product.is_active == is_active)
    if category:
        stmt = stmt.where(Product.category == category)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    allowed = {"name": func.lower(Product.name), "code": Product.code, "category": Product.category, "created": Product.created_at, "status": Product.status}
    rows = db.scalars(stmt.order_by(*_order(Product, sort, dir, allowed)).offset((page - 1) * size).limit(size)).all()
    cc = _counts(db, CustomerProduct, CustomerProduct.product_id, [r.id for r in rows])
    return {"items": [_product_row(db, r, {"c": cc.get(r.id, 0)}) for r in rows], "total": total, "page": page, "size": size}


@products_router.get("/categories")
def product_categories(db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    return {"items": [c for (c,) in db.execute(select(Product.category).where(Product.category.is_not(None)).distinct().order_by(Product.category)) if c]}


def _product_detail(db: Session, p: Product) -> dict:
    out = _product_row(db, p)
    out["colors"] = [{"id": str(c.id), "color_code": c.color_code, "color_name": c.color_name, "hex": c.hex} for c in p.colors]
    out["sizes"] = [{"id": str(s.id), "size_code": s.size_code, "size_label": s.size_label} for s in p.sizes]
    s = get_settings()
    out["limits"] = {"colors": s.max_product_colors, "sizes": s.max_product_sizes}
    return out


@products_router.get("/{product_id}")
def get_product(product_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    return _product_detail(db, _product_or_404(db, product_id))


@products_router.get("/{product_id}/customers")
def product_customers(product_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    _product_or_404(db, product_id)
    rows = db.scalars(select(Customer).join(CustomerProduct, CustomerProduct.customer_id == Customer.id).where(CustomerProduct.product_id == product_id).order_by(func.lower(Customer.name))).all()
    return {"items": [{"id": str(c.id), "code": c.code, "name": c.name} for c in rows]}


@products_router.post("", status_code=status.HTTP_201_CREATED)
def create_product(body: ProductIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    code = body.code or next_code(db, Product, "PRD")
    if db.scalar(select(Product.id).where(Product.code == code)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Product code {code} already exists")
    p = Product(code=code, name=body.name.strip(), description=body.description, category=(body.category or "").strip() or None,
                vendor=(body.vendor or "").strip() or None, details=(body.details or "").strip() or None)
    db.add(p)
    db.flush()
    write_audit(db, user, "create", "product", p.id, after=row_to_dict(p))
    _commit(db, "Product")
    return _product_detail(db, p)


@products_router.patch("/{product_id}")
def update_product(product_id: uuid.UUID, body: ProductPatch, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    p = _product_or_404(db, product_id)
    check_version(p, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    before = row_to_dict(p)
    for k in ("name", "description", "category", "vendor", "details"):
        if k in data:
            setattr(p, k, (data[k].strip() or None) if isinstance(data[k], str) else data[k])
    if "name" in data and not p.name:
        raise _unprocessable("Name is required")
    if "status" in data and data["status"] != p.status:
        if data["status"] == "INACTIVE":
            refuse_if_in_use(db, "product", p.id, "deactivate this product")
        set_status(p, data["status"])
    p.version += 1
    write_audit(db, user, "update", "product", p.id, before=before, after=row_to_dict(p))
    _commit(db, "Product")
    return _product_detail(db, p)


# ---- colors and sizes ----
class ColorIn(BaseModel):
    color_code: str = Field(min_length=1, max_length=30, pattern=r"^[A-Za-z0-9_.\-]+$")
    color_name: str = Field(min_length=1, max_length=80)
    hex: str = Field("#808080", pattern=r"^#[0-9A-Fa-f]{6}$")


class SizeIn(BaseModel):
    size_code: str = Field(min_length=1, max_length=30, pattern=r"^[A-Za-z0-9_.\-/]+$")
    size_label: str = Field(min_length=1, max_length=60)


class ColorsIn(BaseModel):
    version: int
    colors: list[ColorIn]


class SizesIn(BaseModel):
    version: int
    sizes: list[SizeIn]


def _unique(codes: list[str], what: str) -> None:
    seen = set()
    for c in codes:
        if c.lower() in seen:
            raise _unprocessable(f"Duplicate {what} code: {c}")
        seen.add(c.lower())


@products_router.put("/{product_id}/colors")
def set_colors(product_id: uuid.UUID, body: ColorsIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    p = _product_or_404(db, product_id)
    check_version(p, body.version)
    limit = get_settings().max_product_colors
    if len(body.colors) > limit:
        raise _unprocessable(f"A product can have at most {limit} colors")
    _unique([c.color_code for c in body.colors], "color")
    before = [c.color_code for c in p.colors]
    have = {c.color_code.lower(): c for c in p.colors}
    keep = []
    for i, c in enumerate(body.colors):
        row = have.get(c.color_code.lower())
        if row is None:
            row = ProductColor(product_id=p.id, color_code=c.color_code)
        row.color_code, row.color_name, row.hex, row.sort_order = c.color_code, c.color_name.strip(), c.hex.lower(), i
        keep.append(row)
    p.colors = keep  # delete-orphan removes the dropped colors, and their variants with them
    p.version += 1
    db.flush()
    write_audit(db, user, "update", "product", p.id, before={"colors": before}, after={"colors": [c.color_code for c in keep]})
    _commit(db, "Colors")
    db.refresh(p)
    return _product_detail(db, p)


@products_router.put("/{product_id}/sizes")
def set_sizes(product_id: uuid.UUID, body: SizesIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    p = _product_or_404(db, product_id)
    check_version(p, body.version)
    limit = get_settings().max_product_sizes
    if len(body.sizes) > limit:
        raise _unprocessable(f"A product can have at most {limit} sizes")
    _unique([s.size_code for s in body.sizes], "size")
    before = [s.size_code for s in p.sizes]
    have = {s.size_code.lower(): s for s in p.sizes}
    keep = []
    for i, s in enumerate(body.sizes):
        row = have.get(s.size_code.lower())
        if row is None:
            row = ProductSize(product_id=p.id, size_code=s.size_code)
        row.size_code, row.size_label, row.sort_order = s.size_code, s.size_label.strip(), i
        keep.append(row)
    p.sizes = keep
    p.version += 1
    db.flush()
    write_audit(db, user, "update", "product", p.id, before={"sizes": before}, after={"sizes": [s.size_code for s in keep]})
    _commit(db, "Sizes")
    db.refresh(p)
    return _product_detail(db, p)


# ---- variants: the color x size grid ----
class VariantChange(BaseModel):
    color_id: uuid.UUID
    size_id: uuid.UUID
    active: Optional[bool] = None
    sku: Optional[str] = Field(None, max_length=80)
    clear_sku: bool = False


class VariantsIn(BaseModel):
    changes: list[VariantChange] = Field(max_length=2000)


class GenerateIn(BaseModel):
    fill_skus: bool = True
    activate_missing: bool = True


def _grid(db: Session, p: Product) -> dict:
    cells = db.scalars(select(ProductVariant).where(ProductVariant.product_id == p.id)).all()
    total = len(p.colors) * len(p.sizes)
    active = sum(1 for c in cells if c.active)
    return {"colors": [{"id": str(c.id), "color_code": c.color_code, "color_name": c.color_name, "hex": c.hex} for c in p.colors],
            "sizes": [{"id": str(s.id), "size_code": s.size_code, "size_label": s.size_label} for s in p.sizes],
            "cells": [{"color_id": str(c.color_id), "size_id": str(c.size_id), "active": c.active, "sku": c.sku} for c in cells],
            "active_count": active, "total": total, "sku_count": sum(1 for c in cells if c.sku), "version": p.version}


@products_router.get("/{product_id}/variants")
def get_variants(product_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    return _grid(db, _product_or_404(db, product_id))


@products_router.put("/{product_id}/variants")
def set_variants(product_id: uuid.UUID, body: VariantsIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    p = _product_or_404(db, product_id)
    cids, sids = {c.id for c in p.colors}, {s.id for s in p.sizes}
    have = {(v.color_id, v.size_id): v for v in db.scalars(select(ProductVariant).where(ProductVariant.product_id == p.id))}
    taken = {v.sku: (v.color_id, v.size_id) for v in have.values() if v.sku}
    for ch in body.changes:
        if ch.color_id not in cids or ch.size_id not in sids:
            raise _unprocessable("A change refers to a color or size that does not belong to this product")
        key = (ch.color_id, ch.size_id)
        v = have.get(key)
        if v is None:
            v = have[key] = ProductVariant(product_id=p.id, color_id=ch.color_id, size_id=ch.size_id, active=True)
            db.add(v)
        if ch.active is not None:
            v.active = ch.active
        if ch.clear_sku:
            taken.pop(v.sku, None); v.sku = None
        elif ch.sku is not None:
            sku = ch.sku.strip()
            if sku and taken.get(sku, key) != key:
                raise HTTPException(status.HTTP_409_CONFLICT, f"SKU {sku} is already used by another variant of this product")
            taken.pop(v.sku, None); v.sku = sku or None
            if v.sku:
                taken[v.sku] = key
    write_audit(db, user, "update", "product", p.id, after={"variants_changed": len(body.changes)})
    _commit(db, "Variants")
    return _grid(db, p)


def _slug(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "", s).upper()


@products_router.post("/{product_id}/variants/generate")
def generate_variants(product_id: uuid.UUID, body: GenerateIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    """Creates every missing color x size combination (active) and, when asked, a SKU like PRD-0001-NAVY-M for every variant without one."""
    p = _product_or_404(db, product_id)
    have = {(v.color_id, v.size_id): v for v in db.scalars(select(ProductVariant).where(ProductVariant.product_id == p.id))}
    created = 0
    for c in p.colors:
        for s in p.sizes:
            if (c.id, s.id) not in have:
                v = ProductVariant(product_id=p.id, color_id=c.id, size_id=s.id, active=body.activate_missing)
                db.add(v); have[(c.id, s.id)] = v; created += 1
    skus = 0
    if body.fill_skus:
        used = {v.sku for v in have.values() if v.sku}
        cc, ss = {c.id: c for c in p.colors}, {s.id: s for s in p.sizes}
        for (cid, sid), v in have.items():
            if v.sku:
                continue
            base = f"{p.code}-{_slug(cc[cid].color_code)}-{_slug(ss[sid].size_code)}"
            sku, n = base, 1
            while sku in used:
                n += 1; sku = f"{base}-{n}"
            v.sku = sku; used.add(sku); skus += 1
    write_audit(db, user, "update", "product", p.id, after={"variants_created": created, "skus_filled": skus})
    _commit(db, "Variants")
    return {**_grid(db, p), "created": created, "skus_filled": skus}


# ===================================================================================================== locations
class LocationIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    address: Optional[str] = Field(None, max_length=300)
    city: Optional[str] = Field(None, max_length=100)
    country_id: Optional[uuid.UUID] = None
    timezone: Optional[str] = Field(None, max_length=64)
    calendar_id: Optional[uuid.UUID] = None
    code: Optional[str] = Field(None, min_length=1, max_length=50, pattern=r"^[A-Za-z0-9_.\-]+$")


class LocationPatch(BaseModel):
    version: int
    calendar_id: Optional[uuid.UUID] = None
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    address: Optional[str] = Field(None, max_length=300)
    city: Optional[str] = Field(None, max_length=100)
    country_id: Optional[uuid.UUID] = None
    timezone: Optional[str] = Field(None, max_length=64)
    status: Optional[Status] = None


def _location_row(db: Session, loc: Location, extra: dict | None = None) -> dict:
    country = db.get(Country, loc.country_id) if loc.country_id else None
    return {"id": str(loc.id), "code": loc.code, "location_code": loc.code, "name": loc.name, "address": loc.address, "city": loc.city, "timezone": loc.timezone,
            "country_id": str(loc.country_id) if loc.country_id else None, "country": country.name if country else loc.country, "country_code": country.code if country else None,
            "flag": flag(country.code) if country else "", "status": loc.status, "is_active": loc.is_active, "version": loc.version,
            "calendar_id": str(loc.calendar_id) if loc.calendar_id else None, "calendar_name": (db.get(Calendar, loc.calendar_id).name if loc.calendar_id and db.get(Calendar, loc.calendar_id) else None),
            "customer_count": (extra or {}).get("c", db.scalar(select(func.count()).select_from(CustomerLocation).where(CustomerLocation.location_id == loc.id)))}


def _check_calendar(db: Session, cid: uuid.UUID | None) -> None:
    if cid is not None:
        c = db.get(Calendar, cid)
        if c is None or c.status != "ACTIVE":
            raise _unprocessable("Choose an active holiday calendar")


def _location_or_404(db: Session, lid: uuid.UUID) -> Location:
    loc = db.get(Location, lid)
    if loc is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Location not found")
    return loc


@locations_router.get("")
def list_locations(
    q: str | None = None, status_: Optional[Status] = Query(None, alias="status"), country_id: Optional[uuid.UUID] = None, city: str | None = None, is_active: Optional[bool] = None,
    sort: str = "name", dir: Literal["asc", "desc"] = "asc", page: int = Query(1, ge=1), size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db), _: User = Depends(require("masters.view")),
):
    stmt = select(Location)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(or_(Location.code.ilike(like), Location.name.ilike(like), Location.city.ilike(like), Location.address.ilike(like)))
    if status_:
        stmt = stmt.where(Location.status == status_)
    if is_active is not None:
        stmt = stmt.where(Location.is_active == is_active)
    if country_id:
        stmt = stmt.where(Location.country_id == country_id)
    if city:
        stmt = stmt.where(Location.city.ilike(city))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    allowed = {"name": func.lower(Location.name), "code": Location.code, "city": Location.city, "created": Location.created_at, "status": Location.status}
    rows = db.scalars(stmt.order_by(*_order(Location, sort, dir, allowed)).offset((page - 1) * size).limit(size)).all()
    cc = _counts(db, CustomerLocation, CustomerLocation.location_id, [r.id for r in rows])
    return {"items": [_location_row(db, r, {"c": cc.get(r.id, 0)}) for r in rows], "total": total, "page": page, "size": size}


@locations_router.get("/{location_id}")
def get_location(location_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    return _location_row(db, _location_or_404(db, location_id))


@locations_router.get("/{location_id}/customers")
def location_customers(location_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    _location_or_404(db, location_id)
    rows = db.scalars(select(Customer).join(CustomerLocation, CustomerLocation.customer_id == Customer.id).where(CustomerLocation.location_id == location_id).order_by(func.lower(Customer.name))).all()
    return {"items": [{"id": str(c.id), "code": c.code, "name": c.name} for c in rows]}


@locations_router.post("", status_code=status.HTTP_201_CREATED)
def create_location(body: LocationIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    country = _country(db, body.country_id)
    _check_calendar(db, body.calendar_id)
    code = body.code or next_code(db, Location, "LOC")
    if db.scalar(select(Location.id).where(Location.code == code)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Location code {code} already exists")
    loc = Location(code=code, name=body.name.strip(), address=body.address, city=(body.city or "").strip() or None, country_id=body.country_id, country=country.name if country else None, timezone=body.timezone, calendar_id=body.calendar_id)
    db.add(loc)
    db.flush()
    write_audit(db, user, "create", "location", loc.id, after=row_to_dict(loc))
    _commit(db, "Location")
    return _location_row(db, loc)


@locations_router.patch("/{location_id}")
def update_location(location_id: uuid.UUID, body: LocationPatch, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    loc = _location_or_404(db, location_id)
    check_version(loc, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    before = row_to_dict(loc)
    if "calendar_id" in data:
        _check_calendar(db, data["calendar_id"])
        loc.calendar_id = data["calendar_id"]
    if "country_id" in data:
        country = _country(db, data["country_id"])
        loc.country_id, loc.country = data["country_id"], country.name if country else None
    for k in ("name", "address", "city", "timezone"):
        if k in data:
            setattr(loc, k, (data[k].strip() or None) if isinstance(data[k], str) else data[k])
    if "name" in data and not loc.name:
        raise _unprocessable("Name is required")
    if "status" in data and data["status"] != loc.status:
        if data["status"] == "INACTIVE":
            refuse_if_in_use(db, "location", loc.id, "deactivate this location")
        set_status(loc, data["status"])
    loc.version += 1
    write_audit(db, user, "update", "location", loc.id, before=before, after=row_to_dict(loc))
    _commit(db, "Location")
    return _location_row(db, loc)
