"""Notifications inbox, the e-mail outbox and the admin controls for the delay escalation."""
import uuid
from datetime import date, datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.core.deps import current_user, ensure_project_access, get_db, require, require_account_type
from app.config import get_settings
from app.core.escalation import escalated_tasks, queue_email, run_escalations, send_delay_notices, send_weekly_digest, send_weekly_team_mail
from app.models import Notification, OutboundEmail, User

router = APIRouter()  # /notifications
project_router = APIRouter()  # /projects/{project_id}/escalations


def _out(n: Notification) -> dict:
    return {"id": str(n.id), "kind": n.kind, "title": n.title, "body": n.body, "link": n.link, "project_id": str(n.project_id) if n.project_id else None,
            "created_at": n.created_at.replace(tzinfo=n.created_at.tzinfo or timezone.utc).isoformat(), "read": n.read_at is not None}


@router.get("")
def my_notifications(unread: bool = False, size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(Notification).where(Notification.user_id == user.id)
    if unread:
        q = q.where(Notification.read_at.is_(None))
    rows = db.scalars(q.order_by(Notification.created_at.desc()).limit(size)).all()
    n_unread = db.scalar(select(func.count()).select_from(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))) or 0
    return {"items": [_out(n) for n in rows], "unread": n_unread}


class SettingsIn(BaseModel):
    groups: dict[str, dict[str, bool]] = {}
    pause_until: Optional[str] = None


def _settings_out(db: Session, user: User) -> dict:
    from app.core import notify_prefs as np_

    cur = np_.load(db, user.id)
    return {"groups": [{"key": k, "label": v[0], "hint": v[1], "locked_app": v[4], **cur["groups"][k]} for k, v in np_.GROUPS.items()],
            "pause_until": cur["pause_until"], "has_whatsapp": bool(user.whatsapp_number), "whatsapp_number": user.whatsapp_number}


@router.get("/settings")
def my_settings(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """What I want to hear about, and where."""
    return _settings_out(db, user)


@router.put("/settings")
def save_settings(body: SettingsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    from app.core import notify_prefs as np_

    try:
        np_.save(db, user.id, body.groups, body.pause_until)
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "pause_until must be a date (YYYY-MM-DD)")
    db.commit()
    return _settings_out(db, user)


@router.get("/unread-count")
def unread_count(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return {"unread": db.scalar(select(func.count()).select_from(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None))) or 0}


@router.post("/read-all")
def read_all(db: Session = Depends(get_db), user: User = Depends(current_user)):
    r = db.execute(update(Notification).where(Notification.user_id == user.id, Notification.read_at.is_(None)).values(read_at=datetime.now(timezone.utc)))
    db.commit()
    return {"marked": r.rowcount}


@router.post("/{notification_id}/read")
def read_one(notification_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(current_user)):
    n = db.get(Notification, notification_id)
    if n is None or n.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Notification not found")
    if n.read_at is None:
        n.read_at = datetime.now(timezone.utc)
        db.commit()
    return _out(n)


class RunIn(BaseModel):
    dry_run: bool = True  # safe by default: shows what would happen
    as_of: Optional[date] = None
    project_id: Optional[uuid.UUID] = None


@router.post("/escalation/run")
def run_now(body: RunIn, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """Runs the delay escalation now (an Admin). With dry_run (the default) nothing changes: the answer lists what would be moved."""
    rep = run_escalations(db, body.as_of or date.today(), dry_run=body.dry_run, only_project=body.project_id)
    db.commit()
    return rep


@router.post("/digest/run")
def digest_now(body: RunIn, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    rep = send_weekly_digest(db, body.as_of or date.today(), dry_run=body.dry_run)
    db.commit()
    return rep


@router.post("/completed/run")
def completed_now(body: RunIn, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """The weekly 'these many tasks were completed' notice to the level above and the notification users. dry_run lists who would get one."""
    from app.core.escalation import send_weekly_completed

    rep = send_weekly_completed(db, body.as_of or date.today(), dry_run=body.dry_run)
    db.commit()
    return rep


@router.post("/weekly/run")
def weekly_now(body: RunIn, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """The per-person weekly mail (overdue, due next week, done last week). dry_run lists who would get one."""
    rep = send_weekly_team_mail(db, body.as_of or date.today(), dry_run=body.dry_run)
    db.commit()
    return rep


@router.post("/delay-notices/run")
def delay_notices_now(body: RunIn, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """The late-task notices (waits set per project) and the rules' follow-ups. dry_run lists what would be sent."""
    from app.core.automation import run_rule_followups

    rep = send_delay_notices(db, body.as_of or date.today(), dry_run=body.dry_run)
    rep["rule_followups"] = run_rule_followups(db, body.as_of or date.today(), dry_run=body.dry_run)["sent"]
    db.commit()
    return rep


class TestMail(BaseModel):
    to: str


@router.get("/email-status")
def email_status(_: User = Depends(require_account_type("admin"))):
    """Whether this server can send e-mail at all (an SMTP host is set), without ever returning the password."""
    s = get_settings()
    return {"configured": bool(s.smtp_host), "host": s.smtp_host or None, "port": s.smtp_port, "from": s.smtp_from, "login": bool(s.smtp_user)}


@router.post("/test-email")
def test_email(body: TestMail, db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """Sends one test message so an Admin can see that e-mail works. The result is the same status the outbox shows."""
    to = body.to.strip()
    if "@" not in to or " " in to or len(to) > 254:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Enter a valid e-mail address")
    row = queue_email(db, to, "WFX Flow test e-mail", "This is a test message from WFX Flow. If you can read it, e-mail from the platform works.", "info")
    db.commit()
    return {"status": row.status, "to": to}


@router.get("/outbox")
def outbox(size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """Every e-mail the app tried to send. 'not_configured' means no SMTP server is set up, so nothing left the building."""
    rows = db.scalars(select(OutboundEmail).order_by(OutboundEmail.created_at.desc()).limit(size)).all()
    return {"items": [{"id": str(r.id), "to": r.to_email, "subject": r.subject, "kind": r.kind, "status": r.status, "created_at": r.created_at.isoformat()} for r in rows],
            "counts": {s: n for s, n in db.execute(select(OutboundEmail.status, func.count()).group_by(OutboundEmail.status)).all()}}


@project_router.get("/{project_id}/escalations")
def project_escalations(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    ensure_project_access(db, user, project_id)
    return {"items": escalated_tasks(db, project_id)}


@router.get("/whatsapp-outbox")
def whatsapp_outbox(size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    """WhatsApp messages the app wants to send. Until a provider is connected they wait here as 'not_configured'."""
    from app.models import OutboundWhatsApp

    rows = db.scalars(select(OutboundWhatsApp).order_by(OutboundWhatsApp.created_at.desc()).limit(size)).all()
    from app.config import get_settings

    return {"provider": get_settings().whatsapp_provider or None, "items": [{"to": r.to_number, "kind": r.kind, "status": r.status, "body": r.body, "at": r.created_at.isoformat()} for r in rows]}
