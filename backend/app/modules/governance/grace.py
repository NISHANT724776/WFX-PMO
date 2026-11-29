"""Grace days: allowed, used and remaining, with one status per item.

The due date is the current one (latest approved revision, else the baseline). Reference date = the actual finish, or the report date while open.
used = days past the due date (never negative); remaining = allowed - used.
  delayed   = used is more than allowed
  approaching = still open and past the due date but inside the grace days, or due within 3 days
  on_track  = everything else (including items closed within their grace days)
"""
from datetime import date
from typing import Any

SOON_DAYS = 3


def grace_state(due: date | None, actual: date | None, as_of: date, allowed: int) -> dict[str, Any]:
    if due is None:
        return {"used": 0, "remaining": allowed, "state": "no_date", "days_to_due": None}
    ref = actual or as_of
    used = max(0, (ref - due).days)
    to_due = (due - as_of).days
    if used > allowed:
        state = "delayed"
    elif actual is None and (used > 0 or 0 <= to_due <= SOON_DAYS):
        state = "approaching"
    else:
        state = "on_track"
    return {"used": used, "remaining": max(0, allowed - used), "over_by": max(0, used - allowed), "state": state, "days_to_due": None if actual else to_due}
