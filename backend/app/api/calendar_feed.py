"""A private calendar link per person (an .ics feed) so dated tasks show in Outlook or Google Calendar."""
import secrets
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.my_tasks import my_tasks
from app.config import get_settings
from app.core.deps import current_user, get_db
from app.models import CalendarFeed, User

router = APIRouter()  # /calendar-feed (signed in)
public = APIRouter()  # /public/calendar/{token}.ics (the link itself is the key)


def _url(token: str) -> str:
    return f"{get_settings().frontend_url.rstrip('/')}/api/v1/public/calendar/{token}.ics"


@router.get("")
def my_feed(db: Session = Depends(get_db), user: User = Depends(current_user)):
    f = db.scalar(select(CalendarFeed).where(CalendarFeed.user_id == user.id))
    if f is None:
        f = CalendarFeed(user_id=user.id, token=secrets.token_urlsafe(32))
        db.add(f)
        db.commit()
    return {"url": _url(f.token)}


@router.post("/reset")
def reset_feed(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """A new link; the old one stops working at once."""
    f = db.scalar(select(CalendarFeed).where(CalendarFeed.user_id == user.id))
    if f is None:
        f = CalendarFeed(user_id=user.id, token="")
        db.add(f)
    f.token = secrets.token_urlsafe(32)
    db.commit()
    return {"url": _url(f.token)}


def _esc(t: str) -> str:
    return t.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """Lines longer than 75 bytes continue on the next line after one space (RFC 5545)."""
    raw, out = line.encode("utf-8"), []
    while len(raw) > 75:
        cut = 75
        while (raw[cut] & 0xC0) == 0x80:
            cut -= 1
        out.append(raw[:cut].decode("utf-8"))
        raw = b" " + raw[cut:]
    out.append(raw.decode("utf-8"))
    return out


@public.get("/calendar/{token}.ics")
def feed(token: str, db: Session = Depends(get_db)):
    f = db.scalar(select(CalendarFeed).where(CalendarFeed.token == token))
    user = db.get(User, f.user_id) if f is not None else None
    if f is None or user is None or user.status != "ACTIVE":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    data = my_tasks(include_done=False, project_id=None, as_of=None, size=1000, db=db, user=user)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    base = get_settings().frontend_url.rstrip("/")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//WFX Flow//My tasks//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:WFX Flow: my tasks", "REFRESH-INTERVAL;VALUE=DURATION:PT6H"]
    for i in data["items"]:
        if not i["finish"]:
            continue
        end = date.fromisoformat(i["finish"])
        start = date.fromisoformat(i["start"]) if i["start"] else end
        if start > end:
            start = end
        desc = f"{i['project']['code']} {i['project']['name']}" + (f" / {i['phase_name']}" if i["phase_name"] else "") + (f" / {i['status']}" if i["status"] else "") + f"\n{base}/projects/{i['project']['id']}?tab=Plan&task={i['id']}"
        lines += ["BEGIN:VEVENT", f"UID:{i['id']}@wfx-pmo", f"DTSTAMP:{stamp}", f"DTSTART;VALUE=DATE:{start:%Y%m%d}", f"DTEND;VALUE=DATE:{end + timedelta(days=1):%Y%m%d}",
                  f"SUMMARY:{_esc(('LATE: ' if i['overdue'] else '') + '[' + i['project']['code'] + '] ' + i['title'])}", f"DESCRIPTION:{_esc(desc)}", "TRANSP:TRANSPARENT", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    body = "\r\n".join(part for l in lines for part in _fold(l)) + "\r\n"
    return Response(body, media_type="text/calendar; charset=utf-8", headers={"Cache-Control": "private, max-age=300", "Content-Disposition": 'inline; filename="wfx-pmo-my-tasks.ics"'})
