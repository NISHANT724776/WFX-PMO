"""Home dashboard, project health and the risk radar. Read-only; honours record-level project access."""
import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import ensure_project_access, get_db, require
from app.models import Project, User
from app.modules.dashboards import insight, metrics

router = APIRouter()


@router.get("/portfolio")
def portfolio(as_of: date | None = None, customer_id: uuid.UUID | None = None, product_id: uuid.UUID | None = None,
              db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    return insight.portfolio(db, user, as_of or date.today(), customer_id, product_id)


@router.get("/projects/{project_id}")
def project(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    ensure_project_access(db, user, project_id)
    p = db.get(Project, project_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return insight.project_insight(db, metrics.load(db, p, as_of or date.today()))


@router.get("/alerts")
def alerts(as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Compact list for the header bell: high and medium radar items across the projects the user can see."""
    pf = insight.portfolio(db, user, as_of or date.today())
    items = [r for r in pf["radar"] if r["severity"] in ("high", "medium")][:15]
    return {"count": sum(1 for r in pf["radar"] if r["severity"] == "high"), "items": items, "red": pf["totals"]["red"], "amber": pf["totals"]["amber"]}
