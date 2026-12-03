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


@router.get("/tiles")
def tiles(project_ids: str | None = None, as_of: date | None = None, customer_id: uuid.UUID | None = None,
          db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The dashboard tiles counted on the server, over every task of the projects asked for (default: the Home dashboard's projects).
    Open tasks, overdue ones (one grace rule), and the tasks planned this week, next week and this month (the Weekly plan's rule)."""
    from sqlalchemy import select

    from app.api.plan import enrich
    from app.core.deps import accessible_project_ids
    from app.core.kpis import OPEN
    from app.models import WorkItem

    as_of = as_of or date.today()
    allowed = accessible_project_ids(db, user)
    if project_ids:
        try:
            ids = [uuid.UUID(x) for x in project_ids.split(",") if x.strip()][:300]
        except ValueError:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "project_ids must be ids separated by commas")
        projects = [p for p in (db.get(Project, i) for i in ids) if p is not None and (allowed is None or p.id in allowed)]
    else:
        stmt = select(Project).where(Project.status.in_(OPEN)).order_by(Project.code)
        if allowed is not None:
            stmt = stmt.where(Project.id.in_(allowed))
        if customer_id:
            stmt = stmt.where(Project.customer_id == customer_id)
        projects = list(db.scalars(stmt.limit(300)))
    from app.core.fields import denied_records

    rows: list[dict] = []
    periods: dict[str, dict] = {}
    total = 0
    for p in projects:
        t = metrics.task_tiles(metrics.load(db, p, as_of))
        hidden = denied_records(user, "work_item", p.id, p.customer_id)
        keep = [r for r in t["rows"] if r["id"] not in hidden] if hidden else t["rows"]
        rows += keep
        total += t["total"]
        for k, v in t["periods"].items():
            per = periods.setdefault(k, {"start": v["start"], "end": v["end"], "label": v["label"], "ids": []})
            per["ids"] += [i for i in v["ids"] if not hidden or i not in hidden]
    people = enrich(db, list(db.scalars(select(WorkItem).where(WorkItem.id.in_([uuid.UUID(r["id"]) for r in rows]))))) if rows else {}
    for r in rows:
        r["responsible_users"] = people.get(uuid.UUID(r["id"]), {}).get("responsible_users", [])
    work = [r for r in rows if r["kind"] != "milestone"]
    return {"as_of": as_of.isoformat(), "projects": [str(p.id) for p in projects], "rows": rows,
            "counts": {"total": total, "open": len(work), "overdue": sum(1 for r in work if r["is_overdue"]), **{k: len(v["ids"]) for k, v in periods.items()}},
            "periods": periods}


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
