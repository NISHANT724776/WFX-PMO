"""Working-day arithmetic. Pure functions, no database: the one place that knows what a working day is.

A working day is a date that is not a weekly off and not a holiday that applies to the project. Holidays merge from several sources:
the calendar's public holidays, plus the project customer's, its locations' and the project's own.

Conventions (the frontend mirror in src/lib/workdays.ts follows the same ones):
  add_working_days(d, n)        n working days after d (before d when n < 0). d itself need not be a working day. n = 0 returns d.
  working_days_between(a, b)    working days in the half-open range (a, b]. add_working_days(a, k) == b when b is a working day and k is this value.
                                Negative when b is before a, 0 when they are equal.
  count_working_days(a, b)      working days in the closed range [a, b] (what a "working days from Start to Go-Live" figure means).
  next_working_day(d)           the first working day strictly after d.
  Grace days are working days: the delay threshold is add_working_days(target, grace).
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta

DAY_TYPES = ("WORKING", "WEEKLY_OFF", "PUBLIC", "CUSTOMER", "LOCATION", "PROJECT")
_PRECEDENCE = ("PUBLIC", "CUSTOMER", "LOCATION", "PROJECT")


@dataclass(frozen=True)
class WorkCal:
    """The merged rules for one project: weekly offs (0 = Monday ... 6 = Sunday) and the dates that are holidays for it."""
    weekly_offs: frozenset[int] = frozenset({5, 6})
    holidays: dict[date, tuple[str, str]] = field(default_factory=dict)  # date -> (type, name)

    def __post_init__(self):
        if len(self.weekly_offs) >= 7:
            raise ValueError("A calendar cannot have every weekday off")


def merge(weekly_offs, holiday_rows, customer_id=None, location_ids=(), project_id=None) -> WorkCal:
    """Base weekly offs + public + customer + location + project holidays. `holiday_rows` have .date .name .type .customer_id .location_id .project_id."""
    locs = {str(x) for x in location_ids}
    out: dict[date, tuple[str, str]] = {}
    for h in holiday_rows:
        t = h.type
        if t == "CUSTOMER" and (customer_id is None or str(h.customer_id) != str(customer_id)):
            continue
        if t == "LOCATION" and str(h.location_id) not in locs:
            continue
        if t == "PROJECT" and (project_id is None or str(h.project_id) != str(project_id)):
            continue
        cur = out.get(h.date)
        if cur is None or _PRECEDENCE.index(t) < _PRECEDENCE.index(cur[0]):
            out[h.date] = (t, h.name)
    return WorkCal(frozenset(weekly_offs), out)


def day_type(d: date, cal: WorkCal) -> tuple[str, str | None]:
    """(type, holiday name). A holiday wins over a weekly off when both apply."""
    h = cal.holidays.get(d)
    if h:
        return h[0], h[1]
    if d.weekday() in cal.weekly_offs:
        return "WEEKLY_OFF", None
    return "WORKING", None


def is_working_day(d: date, cal: WorkCal) -> bool:
    return d.weekday() not in cal.weekly_offs and d not in cal.holidays


def next_working_day(d: date, cal: WorkCal) -> date:
    return add_working_days(d, 1, cal)


def add_working_days(d: date, n: int, cal: WorkCal) -> date:
    step = 1 if n >= 0 else -1
    left = abs(n)
    cur = d
    while left:
        cur += timedelta(days=step)
        if is_working_day(cur, cal):
            left -= 1
    return cur


def working_days_between(a: date, b: date, cal: WorkCal) -> int:
    if b < a:
        return -working_days_between(b, a, cal)
    n, cur = 0, a
    while cur < b:
        cur += timedelta(days=1)
        if is_working_day(cur, cal):
            n += 1
    return n


def count_working_days(a: date, b: date, cal: WorkCal) -> int:
    if b < a:
        return 0
    return working_days_between(a, b, cal) + (1 if is_working_day(a, cal) else 0)


def calculate_delay(actual: date, target: date, grace_days: int, cal: WorkCal) -> dict:
    """How late `actual` is against `target`, after grace. Both numbers are measured from the threshold (target plus grace WORKING days):
    working_day_delay counts working days, calendar_day_delay counts every day. Never negative."""
    threshold = add_working_days(target, max(0, int(grace_days)), cal)
    return {"working_day_delay": max(0, working_days_between(threshold, actual, cal)), "calendar_day_delay": max(0, (actual - threshold).days), "threshold": threshold}
