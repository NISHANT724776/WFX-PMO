"""What each person wants to hear about, and where. Stored per person in user_prefs under 'notify.settings'.

Groups bundle the notification kinds; each group has three channels (in the app, e-mail, WhatsApp). A few things can never be switched off in the
app (delay and escalation notices, assignments), so nobody misses work that is theirs. 'pause_until' holds back e-mail and WhatsApp until that date."""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import UserPref

KEY = "notify.settings"
# key: (label, hint, kinds, defaults (app, email, whatsapp), app channel locked on)
GROUPS: dict[str, tuple[str, str, set[str], tuple[bool, bool, bool], bool]] = {
    "assignment": ("Work given to me", "Assigned or taken off a task or detail line, a date moved, or a reminder about pending work", {"assignment", "date_moved", "reminder"}, (True, True, True), True),
    "approvals": ("Approvals", "Someone asks for my approval, or decides on my request", {"approval"}, (True, True, True), True),
    "delays": ("Delays and escalations", "Late tasks, late notices to the project manager and top management, escalations", {"delay3", "delay5", "escalation", "digest"}, (True, True, True), True),
    "progress": ("Progress on work I follow", "Someone finishes or updates a task or line I follow", {"progress"}, (True, True, False), False),
    "mentions": ("Mentions and comments", "Someone tags me, or comments on a task I follow", {"mention", "comment"}, (True, True, False), False),
    "weekly": ("My weekly summary", "Every Monday: overdue, due next week, done last week", {"weekly"}, (True, True, True), False),
    "other": ("Everything else", "Register items and other updates", set(), (True, True, False), False),
}
CHANNELS = ("app", "email", "whatsapp")


def group_of(kind: str) -> str:
    return next((g for g, v in GROUPS.items() if kind in v[2]), "other")


def load(db: Session, user_id) -> dict:
    row = db.scalar(select(UserPref).where(UserPref.user_id == user_id, UserPref.key == KEY))
    saved = row.value if row and isinstance(row.value, dict) else {}
    out = {"groups": {}, "pause_until": saved.get("pause_until")}
    for g, (_, _, _, dflt, locked) in GROUPS.items():
        mine = (saved.get("groups") or {}).get(g) or {}
        out["groups"][g] = {c: (True if (c == "app" and locked) else bool(mine.get(c, dflt[i]))) for i, c in enumerate(CHANNELS)}
    return out


def wants(prefs: dict, kind: str, channel: str, today: date | None = None) -> bool:
    on = prefs["groups"][group_of(kind)][channel]
    if not on:
        return False
    if channel != "app" and prefs.get("pause_until"):
        try:
            return (today or date.today()) > date.fromisoformat(str(prefs["pause_until"])[:10])
        except ValueError:
            return True
    return True


def save(db: Session, user_id, groups: dict, pause_until: str | None) -> dict:
    clean = {g: {c: bool(v.get(c)) for c in CHANNELS} for g, v in (groups or {}).items() if g in GROUPS and isinstance(v, dict)}
    if pause_until:
        date.fromisoformat(str(pause_until)[:10])  # ValueError for a bad date
    row = db.scalar(select(UserPref).where(UserPref.user_id == user_id, UserPref.key == KEY))
    if row is None:
        row = UserPref(user_id=user_id, key=KEY)
        db.add(row)
    row.value = {"groups": clean, "pause_until": str(pause_until)[:10] if pause_until else None}
    db.flush()
    return load(db, user_id)
