"""Reports across projects: how every project is doing, on screen and as an Excel file. Limited to the projects the person can open."""
import io
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.summary import project_summary
from app.core.deps import accessible_project_ids, get_db, require
from app.models import Customer, Project, User

router = APIRouter()  # /reports


def _rows(db: Session, user: User, today: date, status: Optional[str], health: Optional[str]) -> list[dict]:
    allowed = accessible_project_ids(db, user)
    q = select(Project).order_by(Project.code)
    if allowed is not None:
        q = q.where(Project.id.in_(allowed))
    if status:
        q = q.where(Project.status == status)
    names = {u.id: u.full_name for u in db.scalars(select(User))}
    custs = {c.id: c.name for c in db.scalars(select(Customer))}
    out = []
    for p in db.scalars(q):
        s = project_summary(p.id, today, db, user)
        if health and s["health"] != health:
            continue
        out.append({"id": str(p.id), "code": p.code, "name": p.name, "customer": custs.get(p.customer_id), "status": p.status, "owner": names.get(p.manager_id), "go_live": s["go_live"],
                    "health": s["health"], "progress": s["progress"], "total": s["counts"]["total"], "done": s["counts"]["done"], "late": s["counts"]["late"], "due_soon": s["counts"]["due_soon"],
                    "blocked": s["counts"]["blocked"], "reasons": s["health_reasons"], "open_risks": sum(s["register"].values())})
    return out


@router.get("/portfolio")
def portfolio(as_of: Optional[date] = None, status: Optional[str] = None, health: Optional[str] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    today = as_of or date.today()
    from app.core import cache

    ckey = ("portfolio", str(user.id), today.isoformat(), status, health)
    hit = cache.get(ckey)
    if hit is not None:
        return hit
    rows = _rows(db, user, today, status, health)
    return cache.put(ckey, {"as_of": today.isoformat(), "items": rows, "totals": {"projects": len(rows), "red": sum(r["health"] == "red" for r in rows), "amber": sum(r["health"] == "amber" for r in rows),
                                                                 "green": sum(r["health"] == "green" for r in rows), "late_tasks": sum(r["late"] for r in rows)}})


@router.get("/portfolio.xlsx")
def portfolio_xlsx(as_of: Optional[date] = None, status: Optional[str] = None, health: Optional[str] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    today = as_of or date.today()
    wb = Workbook()
    ws = wb.active
    ws.title = "Portfolio"
    ws.append(["Code", "Project", "Customer", "Status", "Owner", "Go-live", "Health", "Progress %", "Tasks", "Done", "Late", "Due in 14 days", "Open risks and issues", "Why"])
    fills = {"red": "F8D7D5", "amber": "FCE3C8", "green": "D6EFDD"}
    for r in _rows(db, user, today, status, health):
        ws.append([r["code"], r["name"], r["customer"], r["status"], r["owner"], date.fromisoformat(r["go_live"]) if r["go_live"] else None, {"red": "Late", "amber": "At risk", "green": "On track"}[r["health"]],
                   r["progress"], r["total"], r["done"], r["late"], r["due_soon"], r["open_risks"], "; ".join(r["reasons"])])
        ws.cell(ws.max_row, 7).fill = PatternFill("solid", fgColor=fills[r["health"]])
        ws.cell(ws.max_row, 6).number_format = "dd mmm yyyy"
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="231C4F")
    ws.freeze_panes = "A2"
    for i, col in enumerate(ws.columns, 1):
        ws.column_dimensions[get_column_letter(i)].width = min(max((len(str(c.value)) for c in col if c.value is not None), default=8) + 2, 60)
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="portfolio-{today.isoformat()}.xlsx"'})
