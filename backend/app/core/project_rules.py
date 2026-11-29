"""Project rules shared by the API, the seed and the Data Fix report."""
import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Customer, CustomerLocation, CustomerProduct, DateRevision, DependencyItem, Project, ProjectLocation, ProjectProduct, ProjectSite, User, WorkItem,
)

STATUSES = ("DRAFT", "ACTIVE", "ON_HOLD", "CLOSED")


def has_activity(db: Session, project_id: uuid.UUID) -> bool:
    """Plan tasks, pending items or date revisions exist: the customer can no longer be changed."""
    for model in (WorkItem, DependencyItem, DateRevision):
        if db.scalar(select(model.id).where(model.project_id == project_id).limit(1)) is not None:
            return True
    return False


def notify_owner_assigned(project: Project, owner: User | None) -> None:
    """TODO(Phase 17): tell the owner they were given this project (in-app and e-mail). Nothing is sent yet."""
    return None


def problems(db: Session, p: Project) -> list[str]:
    """Why an existing project breaks the Phase 7 rules (empty when it is fine). Used to flag older projects for review, never to change them."""
    out: list[str] = []
    owner = db.get(User, p.manager_id) if p.manager_id else None
    if owner is None:
        out.append("no owner")
    elif owner.account_type not in ("internal", "admin") or owner.status != "ACTIVE":
        out.append("owner is not an active internal or admin user")
    if not p.start_date or not p.target_go_live:
        out.append("start or go-live date missing")
    elif p.target_go_live < p.start_date:
        out.append("go-live is before start")
    if (p.status or "") not in STATUSES:
        out.append(f"status '{p.status}' is not one of {', '.join(STATUSES)}")
    cust = db.get(Customer, p.customer_id)
    if cust is None or cust.status != "ACTIVE":
        out.append("customer is inactive")
    mapped_p = set(db.scalars(select(CustomerProduct.product_id).where(CustomerProduct.customer_id == p.customer_id)))
    if any(x.product_id not in mapped_p for x in db.scalars(select(ProjectProduct).where(ProjectProduct.project_id == p.id))):
        out.append("a product is not mapped to the customer")
    mapped_l = set(db.scalars(select(CustomerLocation.location_id).where(CustomerLocation.customer_id == p.customer_id)))
    locs = set(db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == p.id))) | set(db.scalars(select(ProjectSite.location_id).where(ProjectSite.project_id == p.id)))
    if locs - mapped_l:
        out.append("a location is not mapped to the customer")
    if p.primary_location_id and p.primary_location_id not in locs:
        out.append("the primary location is not one of the project's locations")
    return out


def scan(db: Session, only_flagged: bool = False) -> int:
    """Recomputes needs_review for every project (or only the flagged ones). Returns how many are flagged afterwards."""
    n = 0
    for p in db.scalars(select(Project)):
        if only_flagged and not p.needs_review:
            continue
        why = problems(db, p)
        p.needs_review, p.review_notes = bool(why), ("; ".join(why)[:500] if why else None)
        n += bool(why)
    db.flush()
    return n


def today() -> date:
    return date.today()
