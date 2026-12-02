"""/kpis: the dashboard's KPIs tab, and the weekly logs behind it (customer update and management review): list, draft, send, review."""
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import kpis as K
from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.models import Project, User, WeeklyLog

router = APIRouter()


@router.get("")
def get_kpis(customer_id: Optional[uuid.UUID] = None, week: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Team, mails, management and overall KPIs for one week (Monday to Sunday; this week by default), over the projects the person can see."""
    return K.compute(db, user, customer_id, week)


def _visible_customers(db: Session, user: User) -> set[uuid.UUID]:
    return {p.customer_id for p in K._scope(db, user, None)}


@router.get("/weekly-logs")
def list_logs(customer_id: Optional[uuid.UUID] = None, week: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The weekly logs for a week (the week before this one by default: it is reported this week)."""
    wk = K.monday(week) if week else K.monday(date.today()) - __import__("datetime").timedelta(days=7)
    cids = _visible_customers(db, user)
    q = select(WeeklyLog).where(WeeklyLog.week_start == wk, WeeklyLog.customer_id.in_(cids)).order_by(WeeklyLog.kind)
    if customer_id:
        q = q.where(WeeklyLog.customer_id == customer_id)
    me_mgmt = {u.id for p in db.scalars(select(Project).where(Project.customer_id.in_(cids))) for u in K.management_users(db, p)}
    return {"week_start": wk.isoformat(), "items": [K.log_out(db, l) for l in db.scalars(q)], "can_send": "projects:write" in user.permission_codes or user.is_admin,
            "can_review": user.is_admin or user.id in me_mgmt}


class DraftIn(BaseModel):
    week: Optional[date] = None
    customer_id: Optional[uuid.UUID] = None


@router.post("/weekly-logs/draft")
def draft(body: DraftIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Drafts (or refreshes the drafts of) the weekly logs now, instead of waiting for Monday."""
    wk = K.monday(body.week) if body.week else K.monday(date.today()) - __import__("datetime").timedelta(days=7)
    if body.customer_id and body.customer_id not in _visible_customers(db, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Customer not found")
    logs = [l for l in K.draft_logs(db, wk, body.customer_id) if user.is_global or l.customer_id in _visible_customers(db, user)]
    db.commit()
    return {"week_start": wk.isoformat(), "items": [K.log_out(db, l) for l in logs]}


def _log(db: Session, user: User, lid: uuid.UUID) -> WeeklyLog:
    log = db.get(WeeklyLog, lid)
    if log is None or log.customer_id not in _visible_customers(db, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Weekly log not found")
    return log


class SendIn(BaseModel):
    note: Optional[str] = Field(None, max_length=4000)


@router.get("/weekly-table")
def weekly_table(customer_id: Optional[uuid.UUID] = None, week: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Customer | Tasks | Team | Management for the week the logs cover (last week by default)."""
    return K.weekly_table(db, user, customer_id, week)


@router.get("/weekly-logs/{lid}/csv")
def log_csv(lid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """The spreadsheet that went with the weekly mail: the closed tasks, their remarks and files."""
    from fastapi.responses import Response

    from app.models import Customer

    log = _log(db, user, lid)
    c = db.get(Customer, log.customer_id)
    name = f"{'update' if log.kind == 'customer_update' else 'review'}-{(c.name if c else 'customer')[:30]}-{log.week_start.isoformat()}.csv".replace(" ", "_")
    return Response(K._csv(log.summary or {}), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/weekly-logs/{lid}/send")
def send(lid: uuid.UUID, body: SendIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    log = _log(db, user, lid)
    if log.status != "draft":
        raise HTTPException(status.HTTP_409_CONFLICT, "This log has already been sent")
    out = K.send_log(db, log, user, body.note)
    write_audit(db, user, "send", "weekly_log", log.id, after={"kind": log.kind, "week_start": log.week_start.isoformat(), **out})
    db.commit()
    return K.log_out(db, log)


class ReviewIn(BaseModel):
    comment: Optional[str] = Field(None, max_length=4000)
    decision_open: bool = False


@router.post("/weekly-logs/{lid}/review")
def review(lid: uuid.UUID, body: ReviewIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Management marks a sent log reviewed, with a comment, and says whether a decision is still open (it then counts until it is closed)."""
    log = _log(db, user, lid)
    if log.status == "draft":
        raise HTTPException(status.HTTP_409_CONFLICT, "Send it first")
    mgmt = {u.id for p in db.scalars(select(Project).where(Project.customer_id == log.customer_id)) for u in K.management_users(db, p)}
    if not (user.is_admin or user.id in mgmt):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only management of this customer's projects can review it")
    K.review_log(db, log, user, body.comment, body.decision_open)
    write_audit(db, user, "review", "weekly_log", log.id, after={"comment": log.review_comment, "decision_open": log.decision_open})
    db.commit()
    return K.log_out(db, log)
