"""Rules shared by the master endpoints: automatic codes, the "used by an active project" hook, optimistic concurrency."""
import re
import uuid

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import Project, ProjectLocation, ProjectProduct, ProjectSite

CLOSED = {"completed", "closed", "cancelled", "canceled", "archived", "done"}


def next_code(db: Session, model, prefix: str, width: int = 4) -> str:
    """CUS-0001, PRD-0001, LOC-0001. Older codes (ACME, ERP, ...) are left alone and do not affect the numbering."""
    pat = re.compile(rf"^{re.escape(prefix)}-(\d+)$")
    top = 0
    for (code,) in db.execute(select(model.code).where(model.code.like(f"{prefix}-%"))):
        m = pat.match(code or "")
        if m:
            top = max(top, int(m.group(1)))
    return f"{prefix}-{top + 1:0{width}d}"


def blocking_projects(db: Session, kind: str, entity_id: uuid.UUID, customer_id: uuid.UUID | None = None) -> list[dict]:
    """Active projects that use this customer / product / location (optionally only those of one customer).

    The hook Phase 7 relies on: unmapping or deactivating is refused while this list is not empty. Projects are "active" until their
    status is Completed, Closed, Cancelled, Archived or Done."""
    if kind == "customer":
        stmt = select(Project).where(Project.customer_id == entity_id)
    elif kind == "product":
        stmt = select(Project).join(ProjectProduct, ProjectProduct.project_id == Project.id).where(ProjectProduct.product_id == entity_id)
    elif kind == "location":
        stmt = select(Project).where(or_(Project.id.in_(select(ProjectSite.project_id).where(ProjectSite.location_id == entity_id)),
                                         Project.id.in_(select(ProjectLocation.project_id).where(ProjectLocation.location_id == entity_id))))
    else:
        raise ValueError(kind)
    if customer_id is not None and kind != "customer":
        stmt = stmt.where(Project.customer_id == customer_id)
    rows = db.scalars(stmt.distinct()).all()
    return [{"id": str(p.id), "code": p.code, "name": p.name, "status": p.status} for p in rows if (p.status or "").strip().lower() not in CLOSED]


def refuse_if_in_use(db: Session, kind: str, entity_id: uuid.UUID, what: str, customer_id: uuid.UUID | None = None) -> None:
    blocking = blocking_projects(db, kind, entity_id, customer_id)
    if blocking:
        names = ", ".join(b["name"] for b in blocking[:3]) + ("..." if len(blocking) > 3 else "")
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "in_use", "message": f"Cannot {what}: used by {len(blocking)} active project(s) ({names}).", "blocking_projects": blocking})


def check_version(obj, expected: int) -> None:
    if (obj.version or 1) != expected:
        raise HTTPException(status.HTTP_409_CONFLICT, {"code": "version_conflict", "message": "Someone else changed this record while you were editing it. Reload to see their changes.", "current_version": obj.version})


def set_status(obj, new: str) -> None:
    """ACTIVE / INACTIVE (soft delete) / DRAFT (made by an import, waiting for review). is_active, which older code reads, follows."""
    obj.status = new
    obj.is_active = new == "ACTIVE"
