"""Effort in man-days: a project's effort and KPIs, its settings, the week's load, time logged on a task, my weekly timesheet, the app-wide settings,
effort across projects and the effort report."""
import io
import uuid
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import may_revise, project_or_404, wi_or_404
from app.core import effort as ef
from app.core.audit import write_audit
from app.core.deps import accessible_project_ids, get_db, require, require_account_type
from app.models import Customer, Project, TimeEntry, User
from app.models.canonical import WorkItem

router = APIRouter()  # /projects
my_router = APIRouter()  # /my
admin_router = APIRouter()  # /settings
portfolio_router = APIRouter()  # /insights
report_router = APIRouter()  # /reports


def _bad(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


# ------------------------------------------------------------------ one project
@router.get("/{project_id}/effort")
def get_effort(project_id: uuid.UUID, as_of: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    out = ef.project_effort(db, p, as_of or date.today())
    out["can_edit"] = may_revise(user, p)
    out["settings"] = ef.settings(db)
    return out


class EffortSettingsIn(BaseModel):
    budget_md: Optional[float] = Field(None, ge=0, le=1_000_000)
    hours_per_day: Optional[float] = Field(None, gt=0, le=24)
    set_baseline: bool = False


@router.put("/{project_id}/effort/settings")
def put_effort_settings(project_id: uuid.UUID, body: EffortSettingsIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """The man-days sold, the length of a man-day (empty = the app default), and 'set_baseline' to fix today's planned total as the baseline."""
    p = project_or_404(db, user, project_id)
    if not may_revise(user, p):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the project manager can change the effort budget")
    data = body.model_dump(exclude_unset=True)
    before = {"effort_budget_md": p.effort_budget_md, "hours_per_day": p.hours_per_day, "effort_baseline_md": p.effort_baseline_md}
    if "budget_md" in data:
        p.effort_budget_md = data["budget_md"]
    if "hours_per_day" in data:
        p.hours_per_day = data["hours_per_day"]
    if body.set_baseline:
        p.effort_baseline_md = ef.project_effort(db, p, date.today(), detail=False)["totals"]["planned_md"]
        p.effort_baseline_at = datetime.now(timezone.utc)
    write_audit(db, user, "update", "project", p.id, before=before, after={"effort_budget_md": p.effort_budget_md, "hours_per_day": p.hours_per_day, "effort_baseline_md": p.effort_baseline_md})
    db.commit()
    return ef.project_effort(db, p, date.today(), detail=False)


class SuggestIn(BaseModel):
    only_empty: bool = True


@router.post("/{project_id}/effort/suggest")
def suggest_effort(project_id: uuid.UUID, body: SuggestIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Fill planned effort from the dates: working days x people on the task x allocation. Only tasks without an estimate unless only_empty is false."""
    from app.api.calendars import project_workcal

    p = project_or_404(db, user, project_id)
    if not may_revise(user, p):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the project manager can fill in the effort")
    cal = project_workcal(db, p)
    rows = [w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.deleted_at.is_(None))) if ef.counts(w)]
    ppl = ef.people_of(db, [w.id for w in rows])
    n = 0
    for w in rows:
        if body.only_empty and w.effort_planned_md is not None:
            continue
        v = ef.suggest(w, cal, len(ppl.get(w.id) or []))
        if v is not None:
            w.effort_planned_md = v
            n += 1
    write_audit(db, user, "update", "project", p.id, after={"effort_suggested_tasks": n})
    db.commit()
    return {"filled": n}


@router.get("/{project_id}/effort/week")
def effort_week(project_id: uuid.UUID, start: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    s = start or date.today()
    s = s - timedelta(days=s.weekday())
    return {"start": s.isoformat(), "people": ef.week_load(db, p, s)}


# ------------------------------------------------------------------ time on one task
def _window(db: Session) -> tuple[date, date]:
    today = date.today()
    return today - timedelta(days=ef.settings(db)["log_back_days"]), today


def _may_log(db: Session, user: User, p: Project, w: WorkItem) -> bool:
    return user.id in (ef.people_of(db, [w.id]).get(w.id) or []) or may_revise(user, p)


def _entry_out(e: TimeEntry, names: dict) -> dict:
    return {"id": str(e.id), "user_id": str(e.user_id), "user_name": names.get(e.user_id), "date": e.entry_date.isoformat(), "hours": e.hours, "note": e.note}


@router.get("/{project_id}/work-items/{wid}/time")
def task_time(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    rows = db.scalars(select(TimeEntry).where(TimeEntry.work_item_id == wid).order_by(TimeEntry.entry_date.desc())).all()
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_({e.user_id for e in rows})))} if rows else {}
    lo, hi = _window(db)
    return {"items": [_entry_out(e, names) for e in rows], "effort": ef.task_efforts(db, p, [w])[w.id], "hours_per_day": ef.hours_per_day(db, p),
            "can_log": _may_log(db, user, p, w), "window": {"from": lo.isoformat(), "to": hi.isoformat()}}


class TimeIn(BaseModel):
    date: date
    hours: float = Field(ge=0, le=24)
    note: Optional[str] = Field(None, max_length=300)


def _put_hours(db: Session, user_id: uuid.UUID, p: Project, w: WorkItem, d: date, hours: float, note: Optional[str] = None, add: bool = False) -> TimeEntry | None:
    lo, hi = _window(db)
    if not lo <= d <= hi:
        raise _bad(f"Time can be logged from {lo.strftime('%d %b')} to today")
    if not ef.counts(w):
        raise _bad("This task does not count for effort")
    e = db.scalar(select(TimeEntry).where(TimeEntry.work_item_id == w.id, TimeEntry.user_id == user_id, TimeEntry.entry_date == d))
    new = round((e.hours if e and add else 0) + hours, 2)
    others = sum(x.hours for x in db.scalars(select(TimeEntry).where(TimeEntry.user_id == user_id, TimeEntry.entry_date == d, TimeEntry.work_item_id != w.id)))
    if others + new > 24:
        raise _bad(f"That makes more than 24 hours on {d.strftime('%d %b')}")
    if new <= 0:
        if e is not None:
            db.delete(e)
        return None
    if e is None:
        e = TimeEntry(project_id=p.id, work_item_id=w.id, user_id=user_id, entry_date=d, hours=new, note=note)
        db.add(e)
    else:
        e.hours = new
        if note is not None:
            e.note = note or None
    if w.status_category == "not_started" and w.actual_start is None:  # time spent means the work has started
        w.actual_start = d
    return e


@router.post("/{project_id}/work-items/{wid}/time", status_code=status.HTTP_201_CREATED)
def log_time(project_id: uuid.UUID, wid: uuid.UUID, body: TimeIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Add hours on a day to my time on this task."""
    p = project_or_404(db, user, project_id)
    w = wi_or_404(db, project_id, wid)
    if not _may_log(db, user, p, w):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the people on this task can log time on it")
    if body.hours <= 0:
        raise _bad("Enter the hours")
    _put_hours(db, user.id, p, w, body.date, body.hours, body.note, add=True)
    write_audit(db, user, "log_time", "work_item", w.id, after={"date": body.date.isoformat(), "hours": body.hours})
    db.commit()
    return task_time(project_id, wid, db, user)


@router.delete("/{project_id}/time/{eid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_time(project_id: uuid.UUID, eid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    e = db.get(TimeEntry, eid)
    if e is None or e.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entry not found")
    if e.user_id != user.id and not may_revise(user, p):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who logged it or the project manager can remove it")
    write_audit(db, user, "delete_time", "work_item", e.work_item_id, before={"date": e.entry_date.isoformat(), "hours": e.hours})
    db.delete(e)
    db.commit()


# ------------------------------------------------------------------ my weekly timesheet
def _monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


@my_router.get("/timesheet")
def my_timesheet(week: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """One row per task I work on that counts for effort and is open or has time this week, with my hours for each day."""
    from sqlalchemy import or_

    from app.models import WorkItemAssignee, WorkItemPerson

    start = _monday(week or date.today())
    end = start + timedelta(days=6)
    allowed = accessible_project_ids(db, user)
    mine = or_(WorkItem.responsible_user_id == user.id, WorkItem.id.in_(select(WorkItemPerson.work_item_id).where(WorkItemPerson.user_id == user.id, WorkItemPerson.kind == "responsible")),
               WorkItem.id.in_(select(WorkItemAssignee.work_item_id).where(WorkItemAssignee.user_id == user.id)))
    logged = select(TimeEntry.work_item_id).where(TimeEntry.user_id == user.id, TimeEntry.entry_date >= start, TimeEntry.entry_date <= end)
    q = select(WorkItem).where(WorkItem.deleted_at.is_(None), WorkItem.kind != "milestone", or_(mine, WorkItem.id.in_(logged)))
    if allowed is not None:
        q = q.where(WorkItem.project_id.in_(allowed))
    rows = []
    entries = defaultdict(dict)
    for e in db.scalars(select(TimeEntry).where(TimeEntry.user_id == user.id, TimeEntry.entry_date >= start, TimeEntry.entry_date <= end)):
        entries[e.work_item_id][e.entry_date.isoformat()] = e.hours
    projects = {}
    for w in db.scalars(q):
        if not ef.counts(w):
            continue
        has = w.id in entries
        closed = w.status_category in ("done", "cancelled")
        fin = w.actual_finish
        if closed and not has and not (fin and start <= fin <= end):
            continue
        s, f = ef._dates(w)
        if not has and not closed and s and s > end:  # not started yet and not due to start this week
            continue
        p = projects.get(w.project_id) or projects.setdefault(w.project_id, db.get(Project, w.project_id))
        rows.append({"work_item_id": str(w.id), "project_id": str(p.id), "project_code": p.code, "project_name": p.name, "title": w.title, "status": w.status_category,
                     "planned_md": w.effort_planned_md, "finish": f.isoformat() if f else None, "hours": entries.get(w.id, {})})
    rows.sort(key=lambda r: (r["project_code"], r["finish"] or "9999"))
    lo, hi = _window(db)
    days = [(start + timedelta(days=i)).isoformat() for i in range(7)]
    return {"week": start.isoformat(), "days": days, "rows": rows, "editable_from": lo.isoformat(), "editable_to": hi.isoformat(), "settings": ef.settings(db),
            "totals": {d: round(sum(r["hours"].get(d, 0) for r in rows), 2) for d in days}}


class SheetCell(BaseModel):
    work_item_id: uuid.UUID
    date: date
    hours: float = Field(ge=0, le=24)


class SheetIn(BaseModel):
    cells: list[SheetCell] = Field(max_length=500)


@my_router.put("/timesheet")
def save_timesheet(body: SheetIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Set my hours for each cell sent (0 removes it). All or nothing."""
    allowed = accessible_project_ids(db, user)
    n = 0
    for c in body.cells:
        w = db.get(WorkItem, c.work_item_id)
        if w is None or w.deleted_at is not None or (allowed is not None and w.project_id not in allowed):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
        p = db.get(Project, w.project_id)
        if not _may_log(db, user, p, w):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You are not on the task “{w.title}”")
        _put_hours(db, user.id, p, w, c.date, c.hours)
        db.flush()
        n += 1
    if n:
        write_audit(db, user, "timesheet", "user", user.id, after={"cells": n})
    db.commit()
    return {"saved": n}


# ------------------------------------------------------------------ app-wide settings (Admin)
class AppEffortIn(BaseModel):
    hours_per_day: float = Field(gt=0, le=24)
    require_logging: bool = False
    log_back_days: int = Field(14, ge=0, le=365)


@admin_router.get("/effort")
def get_app_effort(db: Session = Depends(get_db), _: User = Depends(require("projects:read"))):
    return ef.settings(db)


@admin_router.put("/effort")
def put_app_effort(body: AppEffortIn, db: Session = Depends(get_db), actor: User = Depends(require_account_type("admin"))):
    before = ef.settings(db)
    out = ef.save_settings(db, body.hours_per_day, body.require_logging, body.log_back_days)
    write_audit(db, actor, "settings", "app_setting", None, before=before, after=body.model_dump())
    db.commit()
    return out


# ------------------------------------------------------------------ across projects
def _projects(db: Session, user: User, project_ids: Optional[str], customer_id: Optional[uuid.UUID] = None) -> list[Project]:
    allowed = accessible_project_ids(db, user)
    q = select(Project).where(Project.status.not_in(("CANCELLED", "ARCHIVED"))).order_by(Project.code)
    if allowed is not None:
        q = q.where(Project.id.in_(allowed))
    if project_ids:
        q = q.where(Project.id.in_([uuid.UUID(x) for x in project_ids.split(",") if x.strip()]))
    if customer_id:
        q = q.where(Project.customer_id == customer_id)
    return list(db.scalars(q))


@portfolio_router.get("/effort")
def portfolio_effort(project_ids: Optional[str] = None, customer_id: Optional[uuid.UUID] = None, as_of: Optional[date] = None, db: Session = Depends(get_db),
                     user: User = Depends(require("projects:read"))):
    """Effort KPIs per project, the totals, and how busy each person was over the last four weeks."""
    today = as_of or date.today()
    rows = [ef.project_effort(db, p, today, detail=False) for p in _projects(db, user, project_ids, customer_id)]
    rows = [r for r in rows if r["tasks"]["estimated"] or r["budget_md"] or r["logged"]]
    tot = {k: round(sum(r["totals"][k] for r in rows), 1) for k in ("planned_md", "actual_md", "forecast_md", "earned_md")}
    budget = round(sum(r["budget_md"] or 0 for r in rows), 1)
    pids = [uuid.UUID(r["project_id"]) for r in rows]
    users = list(db.scalars(select(TimeEntry.user_id).where(TimeEntry.project_id.in_(pids)).distinct())) if pids else []
    util = ef.utilisation(db, users, today - timedelta(days=27), today)
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(users)))} if users else {}
    return {"as_of": today.isoformat(), "projects": rows, "totals": {**tot, "budget_md": budget, "over_budget": sum(r["health"] == "red" for r in rows),
            "epi": round(tot["earned_md"] / tot["actual_md"], 2) if tot["actual_md"] else None},
            "utilisation": sorted([{"user_id": str(u), "name": names.get(u, "?"), "pct": v} for u, v in util.items()], key=lambda r: -(r["pct"] or 0))}


def _report_rows(db: Session, user: User, start: date, end: date, project_ids: Optional[str]) -> list[dict]:
    ps = {p.id: p for p in _projects(db, user, project_ids)}
    if not ps:
        return []
    cust = {c.id: c.name for c in db.scalars(select(Customer))}
    agg: dict = defaultdict(float)
    for e in db.scalars(select(TimeEntry).where(TimeEntry.project_id.in_(list(ps)), TimeEntry.entry_date >= start, TimeEntry.entry_date <= end)):
        agg[(e.project_id, e.user_id, e.entry_date.strftime("%Y-%m"))] += e.hours
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_({k[1] for k in agg})))} if agg else {}
    out = []
    for (pid, uid, month), h in sorted(agg.items(), key=lambda kv: (ps[kv[0][0]].code, kv[0][2], names.get(kv[0][1], ""))):
        p = ps[pid]
        hpd = ef.hours_per_day(db, p)
        out.append({"project_code": p.code, "project": p.name, "customer": cust.get(p.customer_id), "person": names.get(uid, "?"), "month": month, "hours": round(h, 2), "man_days": round(h / hpd, 2)})
    return out


@report_router.get("/effort")
def effort_report(start: Optional[date] = Query(None, alias="from"), end: Optional[date] = Query(None, alias="to"), project_ids: Optional[str] = None,
                  db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    end = end or date.today()
    start = start or end.replace(day=1) - timedelta(days=62)
    rows = _report_rows(db, user, start, end, project_ids)
    return {"from": start.isoformat(), "to": end.isoformat(), "rows": rows, "total_hours": round(sum(r["hours"] for r in rows), 2), "total_md": round(sum(r["man_days"] for r in rows), 2)}


@report_router.get("/effort.xlsx")
def effort_report_xlsx(start: Optional[date] = Query(None, alias="from"), end: Optional[date] = Query(None, alias="to"), project_ids: Optional[str] = None,
                       db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    end = end or date.today()
    start = start or end.replace(day=1) - timedelta(days=62)
    wb = Workbook()
    ws = wb.active
    ws.title = "Effort by person"
    ws.append(["Code", "Project", "Customer", "Person", "Month", "Hours", "Man-days"])
    for r in _report_rows(db, user, start, end, project_ids):
        ws.append([r["project_code"], r["project"], r["customer"], r["person"], r["month"], r["hours"], r["man_days"]])
    ws2 = wb.create_sheet("Effort by project")
    ws2.append(["Code", "Project", "Budget (md)", "Planned (md)", "Actual (md)", "Remaining (md)", "Forecast (md)", "Earned (md)", "Used %", "Variance %", "EPI", "SPI", "Unplanned %", "Rework %", "Health"])
    for p in _projects(db, user, project_ids):
        e = ef.project_effort(db, p, end, detail=False)
        t, k = e["totals"], e["kpis"]
        ws2.append([p.code, p.name, e["budget_md"], t["planned_md"], t["actual_md"], t["remaining_md"], t["forecast_md"], t["earned_md"], k["used_pct"], k["variance_pct"], k["epi"], k["spi"],
                    k["unplanned_pct"], k["rework_pct"], {"green": "On track", "amber": "Watch", "red": "Over", "none": "n/a"}[e["health"]]])
    for sheet in (ws, ws2):
        for c in sheet[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="231C4F")
        sheet.freeze_panes = "A2"
        for col in sheet.columns:
            sheet.column_dimensions[col[0].column_letter].width = min(max((len(str(c.value)) for c in col if c.value is not None), default=8) + 2, 40)
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="effort-{start.isoformat()}-to-{end.isoformat()}.xlsx"'})
