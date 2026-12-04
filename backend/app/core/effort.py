"""Effort in man-days, for one project or many.

Per task (only tasks that count for effort):
  planned    the PM's estimate in man-days (effort_planned_md)
  actual     hours logged against the task / hours in a man-day
  remaining  the owner's estimate (effort_remaining_md), else max(planned - actual, 0); 0 once the task is done
  forecast   actual + remaining
  earned     planned x percent complete (done = 100; else the reported percent; else in progress = 50)
  planned to date   planned spread evenly over the task's working days, counted up to today

Per project: totals, the budget (man-days sold) and the baseline (the plan's total when the PM fixed it), and the KPIs:
  used        actual / budget                       (n/a until time is logged or with no budget)
  variance    (forecast - budget) / budget          (budget falls back to the baseline)
  epi         earned / actual                       (effort performance: < 1 means a man-day buys less than planned)
  spi         earned / planned to date              (schedule in effort terms: < 1 means behind)
  unplanned   actual on tasks added after the baseline / actual
  rework      actual on tasks linked to UAT defects / actual
Health of the variance: under 5% green, 5-15% amber, over 15% red.
"""
from __future__ import annotations

import re
import uuid
from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core import workdays as wd
from app.models import AppSetting, Project, TimeEntry, User, WorkItemAssignee, WorkItemPerson
from app.models.canonical import ProjectPhase, WorkItem

DEFAULTS = {"effort.hours_per_day": "8", "effort.require_logging": "false", "effort.log_back_days": "14"}


def settings(db: Session) -> dict:
    v = {k: (db.get(AppSetting, k).value if db.get(AppSetting, k) else d) for k, d in DEFAULTS.items()}
    return {"hours_per_day": float(v["effort.hours_per_day"]), "require_logging": v["effort.require_logging"] == "true", "log_back_days": int(v["effort.log_back_days"])}


def save_settings(db: Session, hours_per_day: float, require_logging: bool, log_back_days: int) -> dict:
    for k, val in (("effort.hours_per_day", str(hours_per_day)), ("effort.require_logging", "true" if require_logging else "false"), ("effort.log_back_days", str(log_back_days))):
        row = db.get(AppSetting, k)
        if row is None:
            db.add(AppSetting(key=k, value=val))
        else:
            row.value = val
    db.flush()
    return settings(db)


def hours_per_day(db: Session, project: Project | None) -> float:
    return float(project.hours_per_day) if project is not None and project.hours_per_day else settings(db)["hours_per_day"]


def counts(w: WorkItem) -> bool:
    """Does this task count for effort? A forced value wins; milestones and customer-side tasks do not count by default."""
    if w.effort_counts is not None:
        return bool(w.effort_counts)
    if w.kind == "milestone" or w.deleted_at is not None:
        return False
    return "customer" not in (w.responsible_party or "").lower()


def pct_done(w: WorkItem) -> float:
    if w.status_category == "done":
        return 100.0
    if w.status_category == "cancelled":
        return 0.0
    if w.percent_complete is not None:
        return float(w.percent_complete)
    return 50.0 if w.status_category == "in_progress" else 0.0


def _dates(w: WorkItem) -> tuple[date | None, date | None]:
    s, f = w.revised_start or w.planned_start, w.revised_finish or w.planned_finish
    if s and f and f < s:
        s, f = f, s
    return s or f, f or s


def people_of(db: Session, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Who works on each task: its responsible people and its assignees."""
    out: dict[uuid.UUID, list[uuid.UUID]] = defaultdict(list)
    if not ids:
        return out
    for wid, uid in db.execute(select(WorkItemPerson.work_item_id, WorkItemPerson.user_id).where(WorkItemPerson.work_item_id.in_(ids), WorkItemPerson.kind == "responsible")).all():
        out[wid].append(uid)
    for wid, uid in db.execute(select(WorkItemAssignee.work_item_id, WorkItemAssignee.user_id).where(WorkItemAssignee.work_item_id.in_(ids))).all():
        out[wid].append(uid)
    for wid, uid in db.execute(select(WorkItem.id, WorkItem.responsible_user_id).where(WorkItem.id.in_(ids), WorkItem.responsible_user_id.is_not(None))).all():
        out[wid].append(uid)
    return {k: list(dict.fromkeys(v)) for k, v in out.items()}


def _allocation(w: WorkItem) -> float:
    m = re.search(r"(\d+(?:\.\d+)?)\s*%", w.resource_allocation or "")
    return min(max(float(m.group(1)) / 100, 0.05), 1.0) if m else 1.0


def suggest(w: WorkItem, cal: wd.WorkCal, n_people: int) -> float | None:
    """Working days of the task x people on it x their allocation (a '50%' in the allocation column halves it)."""
    s, f = _dates(w)
    if not s:
        return None
    days = wd.count_working_days(s, f, cal) or 1
    return round(days * max(n_people, 1) * _allocation(w), 1)


def _share_to(w: WorkItem, cal: wd.WorkCal, upto: date) -> float:
    """Share of the task's working days that fall on or before `upto` (0..1)."""
    s, f = _dates(w)
    if not s:
        return 0.0
    if upto >= f:
        return 1.0
    if upto < s:
        return 0.0
    total = wd.count_working_days(s, f, cal) or 1
    return min(wd.count_working_days(s, upto, cal) / total, 1.0)


def logged_hours(db: Session, project_ids: list[uuid.UUID], start: date | None = None, end: date | None = None) -> dict[uuid.UUID, float]:
    """Hours logged per task."""
    q = select(TimeEntry.work_item_id, func.sum(TimeEntry.hours)).where(TimeEntry.project_id.in_(project_ids))
    if start:
        q = q.where(TimeEntry.entry_date >= start)
    if end:
        q = q.where(TimeEntry.entry_date <= end)
    return {wid: float(h or 0) for wid, h in db.execute(q.group_by(TimeEntry.work_item_id)).all()}


def task_effort(w: WorkItem, hours: float, hpd: float) -> dict:
    planned = float(w.effort_planned_md or 0)
    actual = round(hours / hpd, 2) if hpd else 0.0
    if w.status_category in ("done", "cancelled"):
        remaining = 0.0
    elif w.effort_remaining_md is not None:
        remaining = float(w.effort_remaining_md)
    else:
        remaining = max(planned - actual, 0.0)
    return {"counts": counts(w), "planned_md": round(planned, 2), "actual_md": actual, "remaining_md": round(remaining, 2),
            "forecast_md": round(actual + remaining, 2), "earned_md": round(planned * pct_done(w) / 100, 2), "has_estimate": w.effort_planned_md is not None}


def task_efforts(db: Session, project: Project, rows: list[WorkItem]) -> dict[uuid.UUID, dict]:
    """The effort figures for a batch of tasks of one project (one query for the hours)."""
    hpd = hours_per_day(db, project)
    hrs = logged_hours(db, [project.id])
    return {w.id: task_effort(w, hrs.get(w.id, 0.0), hpd) for w in rows}


def _ratio(a: float, b: float) -> float | None:
    return round(a / b, 2) if b else None


def _pct(a: float, b: float) -> int | None:
    return round(a / b * 100) if b else None


def health(variance_pct: int | None) -> str:
    if variance_pct is None:
        return "none"
    return "green" if variance_pct < 5 else ("amber" if variance_pct <= 15 else "red")


def _rework_ids(db: Session, project_id: uuid.UUID) -> set[uuid.UUID]:
    from app.models import RequirementLink

    out: set[uuid.UUID] = set()
    for st, sid, tt, tid in db.execute(select(RequirementLink.source_type, RequirementLink.source_id, RequirementLink.target_type, RequirementLink.target_id)
                                       .where(RequirementLink.project_id == project_id)).all():
        if st == "work_item" and tt == "uat_defect":
            out.add(sid)
        elif tt == "work_item" and st == "uat_defect":
            out.add(tid)
    return out


def project_effort(db: Session, project: Project, today: date, detail: bool = True) -> dict:
    from app.api.calendars import project_workcal

    hpd = hours_per_day(db, project)
    cal = project_workcal(db, project)
    rows = [w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project.id, WorkItem.deleted_at.is_(None))) if w.kind != "milestone"]
    hrs = logged_hours(db, [project.id])
    counted = [w for w in rows if counts(w)]
    fx = {w.id: task_effort(w, hrs.get(w.id, 0.0), hpd) for w in counted}
    tot = {k: round(sum(f[k] for f in fx.values()), 2) for k in ("planned_md", "actual_md", "remaining_md", "forecast_md", "earned_md")}
    tot["planned_to_date_md"] = round(sum(float(w.effort_planned_md or 0) * _share_to(w, cal, today) for w in counted), 2)
    budget = float(project.effort_budget_md) if project.effort_budget_md else None
    ref = budget or (float(project.effort_baseline_md) if project.effort_baseline_md else None) or (tot["planned_md"] or None)
    actual = tot["actual_md"]
    base_at = project.effort_baseline_at
    unplanned = sum(fx[w.id]["actual_md"] for w in counted if base_at and w.created_at and w.created_at.replace(tzinfo=None) > base_at.replace(tzinfo=None))
    rework_ids = _rework_ids(db, project.id)
    rework = sum(fx[w.id]["actual_md"] for w in counted if w.id in rework_ids)
    variance = round((tot["forecast_md"] - ref) / ref * 100) if ref and tot["forecast_md"] else None
    kpis = {
        "used_pct": _pct(actual, budget) if budget and actual else None,
        "variance_pct": variance,
        "epi": _ratio(tot["earned_md"], actual) if actual else None,
        "spi": _ratio(tot["earned_md"], tot["planned_to_date_md"]) if tot["planned_to_date_md"] else None,
        "unplanned_pct": _pct(unplanned, actual) if actual and base_at else None,
        "rework_pct": _pct(rework, actual) if actual else None,
    }
    out = {"project_id": str(project.id), "code": project.code, "name": project.name, "as_of": today.isoformat(), "hours_per_day": hpd,
           "budget_md": budget, "baseline_md": project.effort_baseline_md, "baseline_at": base_at.isoformat() if base_at else None,
           "reference": "budget" if budget else ("baseline" if project.effort_baseline_md else "plan"),
           "totals": tot, "kpis": kpis, "health": health(variance),
           "tasks": {"counted": len(counted), "estimated": sum(1 for w in counted if w.effort_planned_md is not None), "excluded": len(rows) - len(counted)},
           "baseline_over_budget": bool(budget and tot["planned_md"] > budget), "logged": actual > 0}
    if not detail:
        return out
    # by milestone (phase)
    names = {p.id: p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project.id))}
    by_ph: dict = defaultdict(lambda: {"planned_md": 0.0, "actual_md": 0.0, "forecast_md": 0.0, "earned_md": 0.0})
    for w in counted:
        b = by_ph[w.phase_id]
        for k in b:
            b[k] += fx[w.id][k]
    out["by_milestone"] = [{"phase_id": str(k) if k else None, "name": names.get(k, "No milestone"), **{x: round(v, 2) for x, v in b.items()}} for k, b in by_ph.items()]
    # by person: planned shared equally among the people on a task; actual from what each person logged
    ppl = people_of(db, [w.id for w in counted])
    by_p: dict = defaultdict(lambda: {"planned_md": 0.0, "actual_md": 0.0})
    for w in counted:
        who = ppl.get(w.id) or []
        for uid in who:
            by_p[uid]["planned_md"] += float(w.effort_planned_md or 0) / len(who)
    for uid, h in db.execute(select(TimeEntry.user_id, func.sum(TimeEntry.hours)).where(TimeEntry.project_id == project.id).group_by(TimeEntry.user_id)).all():
        by_p[uid]["actual_md"] += float(h or 0) / hpd
    unames = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(list(by_p))))} if by_p else {}
    util = utilisation(db, list(by_p), today - timedelta(days=27), today)
    out["by_person"] = sorted([{"user_id": str(k), "name": unames.get(k, "?"), "planned_md": round(v["planned_md"], 2), "actual_md": round(v["actual_md"], 2),
                                "utilisation_pct": util.get(k)} for k, v in by_p.items()], key=lambda r: -r["planned_md"])
    # burn-up by week: planned (cumulative, from the task spreads), actual (cumulative, from time entries), the budget line
    starts = [d for w in counted for d in _dates(w) if d]
    first_entry = db.scalar(select(func.min(TimeEntry.entry_date)).where(TimeEntry.project_id == project.id))
    lo = min([*starts, *([first_entry] if first_entry else [])], default=None)
    hi = max([*starts, today], default=today)
    weeks = []
    if lo:
        lo = lo - timedelta(days=lo.weekday())
        if (hi - lo).days > 7 * 104:  # at most two years of points
            lo = hi - timedelta(days=7 * 104)
        daily = dict(db.execute(select(TimeEntry.entry_date, func.sum(TimeEntry.hours)).where(TimeEntry.project_id == project.id).group_by(TimeEntry.entry_date)).all())
        run, d = 0.0, lo
        logged_before = sum(float(h) for dd, h in daily.items() if dd < lo)
        run = logged_before
        while d <= hi + timedelta(days=6):
            end = d + timedelta(days=6)
            run += sum(float(h) for dd, h in daily.items() if d <= dd <= end)
            weeks.append({"week": d.isoformat(), "planned_md": round(sum(float(w.effort_planned_md or 0) * _share_to(w, cal, end) for w in counted), 1),
                          "actual_md": round(run / hpd, 1) if d <= today else None})
            d += timedelta(days=7)
    out["burnup"] = weeks
    return out


def utilisation(db: Session, user_ids: list[uuid.UUID], start: date, end: date) -> dict[uuid.UUID, int | None]:
    """Hours each person logged (on any project) over the hours they had: working days Monday-Friday in the range x the default man-day."""
    if not user_ids:
        return {}
    days = sum(1 for i in range((end - start).days + 1) if (start + timedelta(days=i)).weekday() < 5)
    cap = days * settings(db)["hours_per_day"]
    got = dict(db.execute(select(TimeEntry.user_id, func.sum(TimeEntry.hours)).where(TimeEntry.user_id.in_(user_ids), TimeEntry.entry_date >= start, TimeEntry.entry_date <= end)
                          .group_by(TimeEntry.user_id)).all())
    return {u: (round(float(got[u]) / cap * 100) if cap and got.get(u) else None) for u in user_ids}


def week_load(db: Session, project: Project, start: date) -> list[dict]:
    """Planned man-days per person in the week starting `start` (task effort spread over its working days and shared among its people), against
    the working days they have in that week."""
    from app.api.calendars import project_workcal

    cal = project_workcal(db, project)
    end = start + timedelta(days=6)
    avail = wd.count_working_days(start, end, cal)
    rows = [w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project.id, WorkItem.deleted_at.is_(None))) if counts(w) and w.effort_planned_md and w.status_category not in ("done", "cancelled")]
    ppl = people_of(db, [w.id for w in rows])
    load: dict = defaultdict(float)
    for w in rows:
        s, f = _dates(w)
        if not s or f < start or s > end:
            continue
        total = wd.count_working_days(s, f, cal) or 1
        inside = wd.count_working_days(max(s, start), min(f, end), cal)
        who = ppl.get(w.id) or []
        for uid in who:
            load[uid] += float(w.effort_planned_md) * inside / total / len(who)
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(list(load))))} if load else {}
    return sorted([{"user_id": str(k), "name": names.get(k, "?"), "planned_md": round(v, 1), "available_md": avail, "over": v > avail + 0.05} for k, v in load.items()], key=lambda r: -r["planned_md"])
