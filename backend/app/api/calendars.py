"""Working calendars: CRUD, clone, holidays (bulk add, CSV import with preview) and the day-type preview used by the screens.

Reading needs masters.view; creating and cloning masters.create; editing masters.edit. Every change is audited and checks the record version.
"""
import csv
import io
import uuid
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import workdays as wd
from app.core.audit import row_to_dict, write_audit
from app.core.deps import get_db, require
from app.core.master_rules import check_version
from app.models import Calendar, CalendarHoliday, CalendarWeeklyOff, Customer, Location, Project, User

router = APIRouter()
HType = Literal["PUBLIC", "CUSTOMER", "LOCATION", "PROJECT"]
MAX_RANGE_DAYS = 800


def _422(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


def _commit(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, f"{what}: a record with the same value already exists") from e


def _flush(db: Session, what: str) -> None:
    try:
        db.flush()
    except IntegrityError as e:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, f"{what}: a record with the same value already exists") from e


def _cal_or_404(db: Session, cid: uuid.UUID) -> Calendar:
    c = db.get(Calendar, cid)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Calendar not found")
    return c


def ensure_default_calendar(db: Session) -> Calendar:
    """The default calendar (Monday to Friday working, Saturday and Sunday off). Created once; never overwritten."""
    c = db.scalar(select(Calendar).where(Calendar.is_default.is_(True)))
    if c is None:
        c = Calendar(name="Default calendar", description="Monday to Friday working, Saturday and Sunday off", is_default=True)
        c.weekly_offs = [CalendarWeeklyOff(weekday=5), CalendarWeeklyOff(weekday=6)]
        db.add(c)
        _flush(db, "Calendar")
    return c


def _holiday_out(db: Session, h: CalendarHoliday, names: dict | None = None) -> dict:
    n = names or {}
    return {"id": str(h.id), "date": h.date.isoformat(), "name": h.name, "type": h.type, "customer_id": str(h.customer_id) if h.customer_id else None,
            "location_id": str(h.location_id) if h.location_id else None, "project_id": str(h.project_id) if h.project_id else None,
            "customer_name": n.get(("c", h.customer_id)), "location_name": n.get(("l", h.location_id)), "project_name": n.get(("p", h.project_id))}


def _names(db: Session, hs) -> dict:
    out = {}
    for model, key, attr in ((Customer, "c", "customer_id"), (Location, "l", "location_id"), (Project, "p", "project_id")):
        ids = {getattr(h, attr) for h in hs if getattr(h, attr)}
        if ids:
            out.update({(key, r.id): r.name for r in db.scalars(select(model).where(model.id.in_(ids)))})
    return out


def _cal_out(db: Session, c: Calendar, year: int | None = None, with_holidays: bool = True) -> dict:
    hs = [h for h in c.holidays if year is None or h.date.year == year]
    out = {"id": str(c.id), "name": c.name, "description": c.description, "is_default": c.is_default, "status": c.status, "version": c.version,
           "weekly_offs": [w.weekday for w in c.weekly_offs], "holiday_count": len(c.holidays),
           "project_count": db.scalar(select(func.count()).select_from(Project).where(Project.calendar_id == c.id)) or 0}
    if with_holidays:
        names = _names(db, hs)
        out["holidays"] = [_holiday_out(db, h, names) for h in hs]
    return out


# ------------------------------------------------------------------------------------------------ calendars
class CalendarIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    weekly_offs: list[int] = [5, 6]


class CalendarPatch(BaseModel):
    version: int
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    description: Optional[str] = Field(None, max_length=300)
    weekly_offs: Optional[list[int]] = None
    status: Optional[Literal["ACTIVE", "INACTIVE"]] = None
    is_default: Optional[bool] = None


def _check_offs(offs: list[int]) -> list[int]:
    if any(not isinstance(x, int) or x < 0 or x > 6 for x in offs):
        raise _422("Weekly offs are weekdays 0 (Monday) to 6 (Sunday)")
    u = sorted(set(offs))
    if len(u) >= 7:
        raise _422("A calendar cannot have every weekday off")
    return u


@router.get("")
def list_calendars(db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    rows = db.scalars(select(Calendar).order_by(Calendar.is_default.desc(), func.lower(Calendar.name))).all()
    return {"items": [_cal_out(db, c, with_holidays=False) for c in rows]}


@router.get("/{calendar_id}")
def get_calendar(calendar_id: uuid.UUID, year: Optional[int] = None, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    return _cal_out(db, _cal_or_404(db, calendar_id), year)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_calendar(body: CalendarIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    c = Calendar(name=body.name.strip(), description=body.description)
    c.weekly_offs = [CalendarWeeklyOff(weekday=w) for w in _check_offs(body.weekly_offs)]
    db.add(c)
    _flush(db, "Calendar")
    write_audit(db, user, "create", "calendar", c.id, after=row_to_dict(c))
    _commit(db, "Calendar")
    return _cal_out(db, c)


@router.patch("/{calendar_id}")
def update_calendar(calendar_id: uuid.UUID, body: CalendarPatch, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    c = _cal_or_404(db, calendar_id)
    check_version(c, body.version)
    data = body.model_dump(exclude_unset=True, exclude={"version"})
    before = _cal_out(db, c)
    if "name" in data:
        c.name = data["name"].strip()
    if "description" in data:
        c.description = data["description"]
    if "weekly_offs" in data:
        c.weekly_offs = [CalendarWeeklyOff(weekday=w) for w in _check_offs(data["weekly_offs"])]
    if data.get("is_default"):
        for other in db.scalars(select(Calendar).where(Calendar.is_default.is_(True), Calendar.id != c.id)):
            other.is_default = False
        c.is_default = True
    elif data.get("is_default") is False and c.is_default:
        raise _422("There must always be a default calendar. Make another calendar the default instead.")
    if "status" in data and data["status"] != c.status:
        if data["status"] == "INACTIVE":
            if c.is_default:
                raise _422("The default calendar cannot be deactivated")
            used = db.scalars(select(Project).where(Project.calendar_id == c.id, func.lower(Project.status) != "closed")).all()
            if used:
                raise HTTPException(status.HTTP_409_CONFLICT, {"code": "in_use", "message": f"Used by {len(used)} open project(s): {', '.join(p.name for p in used[:3])}",
                                                               "blocking_projects": [{"id": str(p.id), "code": p.code, "name": p.name, "status": p.status} for p in used]})
        c.status = data["status"]
    c.version += 1
    _flush(db, "Calendar")
    write_audit(db, user, "update", "calendar", c.id, before=before, after=_cal_out(db, c))
    _commit(db, "Calendar")
    return _cal_out(db, c)


class CloneIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    include_holidays: bool = True
    year_shift: int = 0  # copy the holidays into another year (for example +1)


@router.post("/{calendar_id}/clone", status_code=status.HTTP_201_CREATED)
def clone_calendar(calendar_id: uuid.UUID, body: CloneIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    src = _cal_or_404(db, calendar_id)
    c = Calendar(name=body.name.strip(), description=src.description)
    c.weekly_offs = [CalendarWeeklyOff(weekday=w.weekday) for w in src.weekly_offs]
    if body.include_holidays:
        for h in src.holidays:
            try:
                d = h.date.replace(year=h.date.year + body.year_shift)
            except ValueError:  # 29 February moved to a non-leap year
                d = h.date.replace(year=h.date.year + body.year_shift, day=28)
            c.holidays.append(CalendarHoliday(date=d, name=h.name, type=h.type, customer_id=h.customer_id, location_id=h.location_id, project_id=h.project_id))
    db.add(c)
    _flush(db, "Calendar")
    write_audit(db, user, "create", "calendar", c.id, after={**row_to_dict(c), "cloned_from": str(src.id), "holidays": len(c.holidays)})
    _commit(db, "Calendar")
    return _cal_out(db, c)


# ------------------------------------------------------------------------------------------------ holidays
class HolidayIn(BaseModel):
    date: date
    name: str = Field(min_length=1, max_length=150)
    type: HType = "PUBLIC"
    customer_id: Optional[uuid.UUID] = None
    location_id: Optional[uuid.UUID] = None
    project_id: Optional[uuid.UUID] = None


class HolidaysIn(BaseModel):
    version: int
    holidays: list[HolidayIn] = Field(min_length=1, max_length=500)


def _check_holiday(db: Session, h: HolidayIn) -> None:
    need = {"CUSTOMER": ("customer_id", Customer), "LOCATION": ("location_id", Location), "PROJECT": ("project_id", Project)}
    for t, (attr, model) in need.items():
        val = getattr(h, attr)
        if h.type == t and val is None:
            raise _422(f"A {t.lower()} holiday needs the {attr.replace('_id', '')}")
        if h.type != t and val is not None:
            raise _422(f"{attr} is only for {t.lower()} holidays")
        if val is not None and db.get(model, val) is None:
            raise _422(f"Unknown {attr.replace('_id', '')}")


def _key(h) -> tuple:
    return (h.date, h.type, h.customer_id, h.location_id, h.project_id)


@router.get("/{calendar_id}/holidays")
def list_holidays(calendar_id: uuid.UUID, year: Optional[int] = None, type: Optional[HType] = None, q: Optional[str] = None, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    c = _cal_or_404(db, calendar_id)
    hs = [h for h in c.holidays if (year is None or h.date.year == year) and (type is None or h.type == type) and (not q or q.lower() in h.name.lower())]
    names = _names(db, hs)
    return {"items": [_holiday_out(db, h, names) for h in hs]}


@router.post("/{calendar_id}/holidays", status_code=status.HTTP_201_CREATED)
def add_holidays(calendar_id: uuid.UUID, body: HolidaysIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    c = _cal_or_404(db, calendar_id)
    check_version(c, body.version)
    have = {_key(h) for h in c.holidays}
    added = []
    for h in body.holidays:
        _check_holiday(db, h)
        k = (h.date, h.type, h.customer_id, h.location_id, h.project_id)
        if k in have:
            raise HTTPException(status.HTTP_409_CONFLICT, f"{h.date.isoformat()} ({h.type.lower()}) is already a holiday in this calendar")
        have.add(k)
        row = CalendarHoliday(date=h.date, name=h.name.strip(), type=h.type, customer_id=h.customer_id, location_id=h.location_id, project_id=h.project_id)
        c.holidays.append(row); added.append(row)
    c.version += 1
    _flush(db, "Calendar")
    write_audit(db, user, "update", "calendar", c.id, after={"holidays_added": [f"{r.date.isoformat()} {r.name}" for r in added]})
    _commit(db, "Holidays")
    return _cal_out(db, c)


class HolidayPatch(BaseModel):
    version: int
    date: Optional[date] = None
    name: Optional[str] = Field(None, min_length=1, max_length=150)


@router.patch("/{calendar_id}/holidays/{holiday_id}")
def update_holiday(calendar_id: uuid.UUID, holiday_id: uuid.UUID, body: HolidayPatch, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    c = _cal_or_404(db, calendar_id)
    check_version(c, body.version)
    h = next((x for x in c.holidays if x.id == holiday_id), None)
    if h is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Holiday not found")
    before = _holiday_out(db, h)
    if body.date and any(x.id != h.id and _key(x) == (body.date, h.type, h.customer_id, h.location_id, h.project_id) for x in c.holidays):
        raise HTTPException(status.HTTP_409_CONFLICT, "That date is already a holiday of this kind")
    if body.date:
        h.date = body.date
    if body.name:
        h.name = body.name.strip()
    c.version += 1
    _flush(db, "Calendar")
    write_audit(db, user, "update", "calendar", c.id, before={"holiday": before}, after={"holiday": _holiday_out(db, h)})
    _commit(db, "Holiday")
    return _cal_out(db, c)


@router.delete("/{calendar_id}/holidays/{holiday_id}")
def delete_holiday(calendar_id: uuid.UUID, holiday_id: uuid.UUID, version: int, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    c = _cal_or_404(db, calendar_id)
    check_version(c, version)
    h = next((x for x in c.holidays if x.id == holiday_id), None)
    if h is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Holiday not found")
    before = _holiday_out(db, h)
    c.holidays.remove(h)
    c.version += 1
    _flush(db, "Calendar")
    write_audit(db, user, "update", "calendar", c.id, before={"holiday": before})
    _commit(db, "Holiday")
    return _cal_out(db, c)


class CsvIn(BaseModel):
    version: int
    csv: str = Field(max_length=300_000)
    dry_run: bool = True


@router.post("/{calendar_id}/holidays/import-csv")
def import_csv(calendar_id: uuid.UUID, body: CsvIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    """CSV with a header row: date,name[,type[,customer_code[,location_code]]]. Dates are YYYY-MM-DD. With dry_run the rows are checked and nothing is saved."""
    c = _cal_or_404(db, calendar_id)
    check_version(c, body.version)
    reader = csv.DictReader(io.StringIO(body.csv.strip().lstrip("﻿")))
    cols = {(f or "").strip().lower() for f in (reader.fieldnames or [])}
    if not {"date", "name"} <= cols:
        raise _422("The CSV needs a header row with at least the columns date and name")
    custs = {x.code.lower(): x.id for x in db.scalars(select(Customer))}
    locs = {x.code.lower(): x.id for x in db.scalars(select(Location))}
    have = {_key(h) for h in c.holidays}
    rows, good = [], []
    for i, raw in enumerate(reader, start=2):
        r = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items()}
        status_, note = "ok", None
        try:
            d = date.fromisoformat(r.get("date", ""))
        except ValueError:
            rows.append({"line": i, "date": r.get("date"), "name": r.get("name"), "type": r.get("type") or "PUBLIC", "status": "error", "note": "The date must be YYYY-MM-DD"}); continue
        t = (r.get("type") or "PUBLIC").upper()
        cust, loc = custs.get(r.get("customer_code", "").lower()), locs.get(r.get("location_code", "").lower())
        if not r.get("name"):
            status_, note = "error", "The name is empty"
        elif t not in ("PUBLIC", "CUSTOMER", "LOCATION"):
            status_, note = "error", "The type must be PUBLIC, CUSTOMER or LOCATION"
        elif t == "CUSTOMER" and not cust:
            status_, note = "error", "Unknown or missing customer_code"
        elif t == "LOCATION" and not loc:
            status_, note = "error", "Unknown or missing location_code"
        else:
            k = (d, t, cust if t == "CUSTOMER" else None, loc if t == "LOCATION" else None, None)
            if k in have:
                status_, note = "duplicate", "Already a holiday in this calendar"
            else:
                have.add(k); good.append(CalendarHoliday(date=d, name=r["name"], type=t, customer_id=k[2], location_id=k[3]))
        rows.append({"line": i, "date": d.isoformat(), "name": r.get("name"), "type": t, "status": status_, "note": note})
    summary = {"ok": sum(r["status"] == "ok" for r in rows), "duplicate": sum(r["status"] == "duplicate" for r in rows), "error": sum(r["status"] == "error" for r in rows)}
    if body.dry_run:
        return {"dry_run": True, "rows": rows, "summary": summary}
    if summary["error"]:
        raise _422(f"{summary['error']} row(s) have errors. Fix them or remove those rows, then import again.")
    c.holidays.extend(good)
    c.version += 1
    _flush(db, "Calendar")
    write_audit(db, user, "update", "calendar", c.id, after={"holidays_imported": len(good), "skipped_duplicates": summary["duplicate"]})
    _commit(db, "Holidays")
    return {"dry_run": False, "rows": rows, "summary": summary, "calendar": _cal_out(db, c)}


# ------------------------------------------------------------------------------------------------ preview of day types
@router.get("/{calendar_id}/preview")
def preview(calendar_id: uuid.UUID, from_: date = Query(..., alias="from"), to: date = Query(...), customer_id: Optional[uuid.UUID] = None,
            location_id: list[uuid.UUID] = Query(default=[]), project_id: Optional[uuid.UUID] = None, db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    """What each date in the range is for this calendar (and customer, locations, project): WORKING, WEEKLY_OFF or a holiday type."""
    c = _cal_or_404(db, calendar_id)
    if to < from_:
        raise _422("to is before from")
    if (to - from_).days > MAX_RANGE_DAYS:
        raise _422(f"The range is limited to {MAX_RANGE_DAYS} days")
    cal = wd.merge([w.weekday for w in c.weekly_offs], c.holidays, customer_id, location_id, project_id)
    days, d = [], from_
    while d <= to:
        t, name = wd.day_type(d, cal)
        days.append({"date": d.isoformat(), "weekday": d.weekday(), "type": t, "name": name, "working": t == "WORKING"})
        d += timedelta(days=1)
    return {"calendar_id": str(c.id), "from": from_.isoformat(), "to": to.isoformat(), "working_days": sum(x["working"] for x in days), "days": days}


# ------------------------------------------------------------------------------------------------ a project's working calendar
def calendar_for_locations(db: Session, primary_location_id: uuid.UUID | None, location_ids: list[uuid.UUID]) -> Calendar | None:
    """The holiday calendar a new project should start with: its primary location's, else the first chosen location that has one."""
    order = ([primary_location_id] if primary_location_id else []) + [x for x in location_ids if x != primary_location_id]
    for lid in order:
        loc = db.get(Location, lid)
        if loc is not None and loc.calendar_id:
            cal = db.get(Calendar, loc.calendar_id)
            if cal is not None and cal.status == "ACTIVE":
                return cal
    return None


def project_workcal(db: Session, project) -> wd.WorkCal:
    """What a working day is for one project: the project calendar's weekly offs; its holidays; plus the public and location holidays of every
    location's own calendar, the customer's holidays and the project's own. Plan dates and delay maths use this."""
    from app.models import ProjectLocation

    cal = db.get(Calendar, project.calendar_id) if project.calendar_id else ensure_default_calendar(db)
    lids = list(db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == project.id)))
    rows = list(cal.holidays)
    seen = {cal.id}
    for loc in db.scalars(select(Location).where(Location.id.in_(lids))) if lids else []:
        if loc.calendar_id and loc.calendar_id not in seen:
            seen.add(loc.calendar_id)
            lc = db.get(Calendar, loc.calendar_id)
            if lc is not None:
                rows += [h for h in lc.holidays if h.type in ("PUBLIC", "CUSTOMER", "LOCATION")]
    return wd.merge([w.weekday for w in cal.weekly_offs], rows, project.customer_id, lids, project.id)


def snap_to_working_day(d: date | None, cal: wd.WorkCal) -> tuple[date | None, dict | None]:
    """A date on a weekly off or holiday moves to the next working day. Returns the date and, when it moved, what happened."""
    if d is None or wd.is_working_day(d, cal):
        return d, None
    t, name = wd.day_type(d, cal)
    n = d
    while not wd.is_working_day(n, cal):
        n += timedelta(days=1)
    return n, {"from": d.isoformat(), "to": n.isoformat(), "because": name or ("weekly off" if t == "WEEKLY_OFF" else t.lower() + " holiday")}
