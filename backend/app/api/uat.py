"""UAT the standard way: test cycles (dates, entry and exit criteria, customer sign-off), running a scenario (every run is kept, a failure can
raise its defect in the same step), the tester's queue, and carrying what did not pass into the next cycle.

Exit check of a cycle: every scenario in it has been run (no Not run or In progress), the pass rate reaches the cycle's target, and no
critical or high defect is still open against its scenarios. A cycle that misses the check can only be signed off with exceptions, and a note.
"""
import uuid
from collections import Counter
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import row_to_dict, write_audit
from app.core.deps import get_db, require
from app.models import Project, User
from app.models.workspace import UatCycle, UatDefect, UatRun, UatScenario
from app.modules.dashboards.trackers import DEFECT_OPEN, RESULTS, UAT_NOT_DONE, scenario_overdue

router = APIRouter()
RESULT = Literal["passed", "failed", "blocked", "retest", "in_progress"]


# ------------------------------------------------------------------ helpers
def _scenarios(db: Session, pid: uuid.UUID, cycle: str | None = None) -> list[UatScenario]:
    q = select(UatScenario).where(UatScenario.project_id == pid)
    if cycle is not None:
        q = q.where(UatScenario.cycle == cycle)
    return list(db.scalars(q.order_by(UatScenario.sort_order, UatScenario.scenario_id)))


def _stats(db: Session, p: Project, rows: list[UatScenario], target: int, as_of: date) -> dict:
    c = Counter(u.result for u in rows)
    total = len(rows)
    ids = [u.id for u in rows]
    open_def = list(db.scalars(select(UatDefect).where(UatDefect.project_id == p.id, UatDefect.scenario_id.in_(ids), UatDefect.status.in_(DEFECT_OPEN)))) if ids else []
    sev = Counter(d.severity for d in open_def)
    pass_rate = round(c["passed"] / total * 100, 1) if total else None
    unrun = c["not_run"] + c["in_progress"]
    checks = [
        {"key": "executed", "ok": total > 0 and unrun == 0, "text": "Every scenario has been run" if total else "The cycle has no scenarios", "detail": f"{unrun} still to run" if unrun else None},
        {"key": "pass_rate", "ok": pass_rate is not None and pass_rate >= target, "text": f"Pass rate at least {target}%", "detail": f"now {pass_rate if pass_rate is not None else 'n/a'}%"},
        {"key": "defects", "ok": not (sev["critical"] or sev["high"]), "text": "No critical or high defect open", "detail": f"{sev['critical']} critical, {sev['high']} high open" if (sev["critical"] or sev["high"]) else None},
    ]
    return {"total": total, "by_result": {r: c[r] for r in RESULTS}, "pass_rate": pass_rate, "executed_pct": round((total - unrun) / total * 100, 1) if total else None,
            "open_defects": len(open_def), "open_by_severity": {s: sev[s] for s in ("critical", "high", "medium", "low")},
            "overdue": sum(1 for u in rows if scenario_overdue(u, as_of, p.delay_grace_days or 0)), "checks": checks, "exit_ok": all(x["ok"] for x in checks)}


def _cycle_out(db: Session, p: Project, c: UatCycle, as_of: date) -> dict:
    d = jsonable_encoder(row_to_dict(c))
    d["stats"] = _stats(db, p, _scenarios(db, p.id, c.name), c.target_pass_rate, as_of)
    return d


def _cycle_or_404(db: Session, pid: uuid.UUID, cid: uuid.UUID) -> UatCycle:
    c = db.get(UatCycle, cid)
    if c is None or c.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Cycle not found")
    return c


def _scenario_or_404(db: Session, pid: uuid.UUID, sid: uuid.UUID) -> UatScenario:
    u = db.get(UatScenario, sid)
    if u is None or u.project_id != pid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Scenario not found")
    return u


def _next_defect_ref(db: Session, pid: uuid.UUID) -> str:
    n = db.scalar(select(func.count()).select_from(UatDefect).where(UatDefect.project_id == pid)) or 0
    while True:
        n += 1
        ref = f"DEF-{n:03d}"
        if not db.scalar(select(UatDefect.id).where(UatDefect.project_id == pid, UatDefect.defect_ref == ref)):
            return ref


def _run_out(r: UatRun, refs: dict) -> dict:
    d = jsonable_encoder(row_to_dict(r))
    d["defect_ref"] = refs.get(r.defect_id)
    return d


# ------------------------------------------------------------------ cycles
class CycleIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    status: Literal["planned", "active", "closed"] = "planned"
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    entry_criteria: Optional[str] = Field(None, max_length=4000)
    exit_criteria: Optional[str] = Field(None, max_length=4000)
    target_pass_rate: int = Field(95, ge=1, le=100)


class CyclePatch(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=60)
    status: Optional[Literal["planned", "active", "closed"]] = None
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    entry_criteria: Optional[str] = Field(None, max_length=4000)
    exit_criteria: Optional[str] = Field(None, max_length=4000)
    target_pass_rate: Optional[int] = Field(None, ge=1, le=100)
    model_config = {"extra": "forbid"}


def _check_dates(c: UatCycle) -> None:
    if c.start_date and c.end_date and c.end_date < c.start_date:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The cycle ends before it starts")


@router.get("/{project_id}/uat/cycles")
def list_cycles(project_id: uuid.UUID, as_of: date | None = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = project_or_404(db, user, project_id)
    as_of = as_of or date.today()
    cycles = list(db.scalars(select(UatCycle).where(UatCycle.project_id == project_id).order_by(UatCycle.sort_order, UatCycle.start_date, UatCycle.name)))
    named = {c.name for c in cycles}
    # cycles that scenarios name (an imported sheet) but nobody set up yet: listed so they can be set up with one click
    loose = sorted({u.cycle for u in _scenarios(db, project_id) if u.cycle and u.cycle not in named})
    unassigned = [u for u in _scenarios(db, project_id) if not u.cycle]
    return {"cycles": [_cycle_out(db, p, c, as_of) for c in cycles], "not_set_up": loose, "unassigned": len(unassigned)}


@router.post("/{project_id}/uat/cycles", status_code=status.HTTP_201_CREATED)
def create_cycle(project_id: uuid.UUID, body: CycleIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = project_or_404(db, user, project_id)
    name = body.name.strip()
    if db.scalar(select(UatCycle.id).where(UatCycle.project_id == project_id, UatCycle.name == name)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"There is already a cycle called {name}")
    last = db.scalar(select(func.max(UatCycle.sort_order)).where(UatCycle.project_id == project_id)) or 0
    c = UatCycle(project_id=project_id, sort_order=last + 1, **{**body.model_dump(), "name": name})
    _check_dates(c)
    db.add(c)
    db.flush()
    write_audit(db, user, "create", "uat_cycle", c.id, after=row_to_dict(c))
    db.commit()
    return _cycle_out(db, p, c, date.today())


@router.patch("/{project_id}/uat/cycles/{cid}")
def patch_cycle(project_id: uuid.UUID, cid: uuid.UUID, body: CyclePatch, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = project_or_404(db, user, project_id)
    c = _cycle_or_404(db, project_id, cid)
    before = row_to_dict(c)
    data = body.model_dump(exclude_unset=True)
    if "name" in data and data["name"].strip() != c.name:
        new = data["name"].strip()
        if db.scalar(select(UatCycle.id).where(UatCycle.project_id == project_id, UatCycle.name == new)):
            raise HTTPException(status.HTTP_409_CONFLICT, f"There is already a cycle called {new}")
        for u in _scenarios(db, project_id, c.name):  # the scenarios follow the new name
            u.cycle = new
        data["name"] = new
    if data.get("status") in ("planned", "active") and c.signoff_date:
        c.signoff_by = c.signoff_date = c.signoff_note = None  # reopened: the sign-off is withdrawn (kept in the audit log)
    for k, v in data.items():
        setattr(c, k, v)
    _check_dates(c)
    write_audit(db, user, "update", "uat_cycle", c.id, before=before, after=row_to_dict(c))
    db.commit()
    return _cycle_out(db, p, c, date.today())


@router.delete("/{project_id}/uat/cycles/{cid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_cycle(project_id: uuid.UUID, cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    project_or_404(db, user, project_id)
    c = _cycle_or_404(db, project_id, cid)
    n = len(_scenarios(db, project_id, c.name))
    if n:
        raise HTTPException(status.HTTP_409_CONFLICT, f"{n} scenario(s) are in this cycle. Move them to another cycle first")
    write_audit(db, user, "delete", "uat_cycle", c.id, before=row_to_dict(c))
    db.delete(c)
    db.commit()


class SignoffIn(BaseModel):
    signoff_by: str = Field(min_length=2, max_length=150)
    signoff_date: date
    note: Optional[str] = Field(None, max_length=4000)
    with_exceptions: bool = False


@router.post("/{project_id}/uat/cycles/{cid}/signoff")
def signoff(project_id: uuid.UUID, cid: uuid.UUID, body: SignoffIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = project_or_404(db, user, project_id)
    c = _cycle_or_404(db, project_id, cid)
    if body.signoff_date > date.today():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The sign-off date is in the future")
    st = _stats(db, p, _scenarios(db, project_id, c.name), c.target_pass_rate, date.today())
    missed = [f"{x['text']} ({x['detail']})" if x["detail"] else x["text"] for x in st["checks"] if not x["ok"]]
    if missed and not body.with_exceptions:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The exit criteria are not met: " + "; ".join(missed) + ". Sign off with exceptions to accept them")
    if missed and not (body.note or "").strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Signing off with exceptions needs a note saying what was accepted and why")
    before = row_to_dict(c)
    c.signoff_by, c.signoff_date, c.status = body.signoff_by.strip(), body.signoff_date, "closed"
    c.signoff_note = ((("Signed off with exceptions: " + "; ".join(missed) + ". ") if missed else "") + (body.note or "").strip()) or None
    c.snapshot = jsonable_encoder({k: st[k] for k in ("total", "by_result", "pass_rate", "open_by_severity")} | {"at": date.today()})
    write_audit(db, user, "signoff", "uat_cycle", c.id, before=before, after=row_to_dict(c))
    db.commit()
    return _cycle_out(db, p, c, date.today())


class CarryIn(BaseModel):
    to_name: str = Field(min_length=1, max_length=60)
    which: Literal["not_passed", "all"] = "not_passed"
    start_date: Optional[date] = None
    end_date: Optional[date] = None


@router.post("/{project_id}/uat/cycles/{cid}/carry")
def carry(project_id: uuid.UUID, cid: uuid.UUID, body: CarryIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Start the next cycle: the scenarios that did not pass (or all, for a regression round) move to it, back to Not run.
    Their results so far stay in each scenario's run history and in this cycle's snapshot."""
    p = project_or_404(db, user, project_id)
    c = _cycle_or_404(db, project_id, cid)
    to = body.to_name.strip()
    if to == c.name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pick a different cycle to carry into")
    rows = _scenarios(db, project_id, c.name)
    st = _stats(db, p, rows, c.target_pass_rate, date.today())
    if not c.snapshot:
        c.snapshot = jsonable_encoder({k: st[k] for k in ("total", "by_result", "pass_rate", "open_by_severity")} | {"at": date.today()})
    nxt = db.scalar(select(UatCycle).where(UatCycle.project_id == project_id, UatCycle.name == to))
    if nxt is None:
        last = db.scalar(select(func.max(UatCycle.sort_order)).where(UatCycle.project_id == project_id)) or 0
        nxt = UatCycle(project_id=project_id, name=to, status="active", start_date=body.start_date, end_date=body.end_date,
                       entry_criteria=c.entry_criteria, exit_criteria=c.exit_criteria, target_pass_rate=c.target_pass_rate, sort_order=last + 1)
        _check_dates(nxt)
        db.add(nxt)
    moved = 0
    for u in rows:
        if body.which == "not_passed" and u.result == "passed":
            continue
        if u.result != "not_run" and not db.scalar(select(UatRun.id).where(UatRun.scenario_id == u.id, UatRun.cycle == c.name)):
            # a result set before runs were recorded (an import, an edit): keep it in the history before resetting
            db.add(UatRun(project_id=project_id, scenario_id=u.id, cycle=c.name, tester=u.tester, executed_date=u.executed_date, result=u.result,
                          actual_result=u.actual_result, recorded_by=user.email))
        u.cycle, u.result, u.result_raw, u.executed_date, u.actual_result = to, "not_run", None, None, None
        moved += 1
    if c.status != "closed":
        c.status = "closed"
    db.flush()
    write_audit(db, user, "carry", "uat_cycle", c.id, after={"to": to, "moved": moved, "which": body.which})
    db.commit()
    return {"moved": moved, "cycle": _cycle_out(db, p, nxt, date.today())}


# ------------------------------------------------------------------ running a scenario
class DefectIn(BaseModel):
    title: str = Field(min_length=3, max_length=1000)
    severity: Literal["low", "medium", "high", "critical"] = "medium"
    description: Optional[str] = Field(None, max_length=8000)
    owner_name: Optional[str] = Field(None, max_length=150)
    target_date: Optional[date] = None


class RunIn(BaseModel):
    result: RESULT
    tester: str = Field(min_length=1, max_length=150)
    executed_date: date
    actual_result: Optional[str] = Field(None, max_length=8000)
    defect: Optional[DefectIn] = None


@router.post("/{project_id}/uat/scenarios/{sid}/run")
def run_scenario(project_id: uuid.UUID, sid: uuid.UUID, body: RunIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = project_or_404(db, user, project_id)
    u = _scenario_or_404(db, project_id, sid)
    if body.executed_date > date.today():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The executed date is in the future")
    actual = (body.actual_result or "").strip() or None
    if body.result in ("failed", "blocked") and not actual:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Say what actually happened" + (" (what went wrong)" if body.result == "failed" else " (what blocks the test)"))
    if body.defect and body.result != "failed":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A defect is raised only when the scenario fails")
    if body.result == "passed":
        n = db.scalar(select(func.count()).select_from(UatDefect).where(UatDefect.scenario_id == u.id, UatDefect.status.in_(DEFECT_OPEN))) or 0
        if n:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{n} open defect(s) are linked to this scenario. Close them before marking it Passed")
    if u.cycle:
        cyc = db.scalar(select(UatCycle).where(UatCycle.project_id == project_id, UatCycle.name == u.cycle))
        if cyc is not None and cyc.signoff_date:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{u.cycle} is signed off. Carry the scenario into the next cycle, or reopen the cycle")
    before = row_to_dict(u)
    defect = None
    if body.defect:
        defect = UatDefect(project_id=project_id, scenario_id=u.id, product_id=u.product_id, defect_ref=_next_defect_ref(db, project_id), match_key="",
                           title=body.defect.title.strip(), description=body.defect.description or actual, severity=body.defect.severity, status="open",
                           raised_on=body.executed_date, raised_by=body.tester.strip(), owner_name=body.defect.owner_name, target_date=body.defect.target_date)
        db.add(defect)
        db.flush()
        write_audit(db, user, "create", "uat_defect", defect.id, after=row_to_dict(defect))
        u.defect_ref = ", ".join(x for x in ((u.defect_ref or "").strip(), defect.defect_ref) if x)[:120]
    u.result, u.result_raw, u.tester, u.executed_date, u.actual_result = body.result, None, body.tester.strip(), body.executed_date, actual if body.result != "passed" else (actual or None)
    run = UatRun(project_id=project_id, scenario_id=u.id, cycle=u.cycle, tester=u.tester, executed_date=body.executed_date, result=body.result,
                 actual_result=actual, defect_id=defect.id if defect else None, recorded_by=user.email)
    db.add(run)
    db.flush()
    write_audit(db, user, "run", "uat_scenario", u.id, before=before, after=row_to_dict(u))
    db.commit()
    return {"scenario": jsonable_encoder(row_to_dict(u)), "run": _run_out(run, {defect.id: defect.defect_ref} if defect else {}),
            "defect": jsonable_encoder(row_to_dict(defect)) if defect else None}


@router.get("/{project_id}/uat/scenarios/{sid}/runs")
def scenario_runs(project_id: uuid.UUID, sid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    u = _scenario_or_404(db, project_id, sid)
    runs = list(db.scalars(select(UatRun).where(UatRun.scenario_id == u.id).order_by(UatRun.recorded_at.desc())))
    ids = [r.defect_id for r in runs if r.defect_id]
    refs = {d.id: d.defect_ref for d in db.scalars(select(UatDefect).where(UatDefect.id.in_(ids)))} if ids else {}
    defects = [jsonable_encoder({"id": d.id, "defect_ref": d.defect_ref, "title": d.title, "severity": d.severity, "status": d.status})
               for d in db.scalars(select(UatDefect).where(UatDefect.scenario_id == u.id).order_by(UatDefect.raised_on))]
    return {"runs": [_run_out(r, refs) for r in runs], "defects": defects}


@router.get("/{project_id}/uat/queue")
def queue(project_id: uuid.UUID, cycle: str | None = None, mine: bool = False, include_done: bool = False, as_of: date | None = None,
          db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """What there is to test, in order: overdue first, then by planned date. 'mine' = scenarios whose tester is me."""
    p = project_or_404(db, user, project_id)
    as_of = as_of or date.today()
    rows = _scenarios(db, project_id, cycle if cycle else None)
    if not include_done:
        rows = [u for u in rows if u.result in UAT_NOT_DONE]
    if mine:
        me = (user.full_name or "").strip().lower()
        rows = [u for u in rows if (u.tester or "").strip().lower() in (me, (user.email or "").lower())]
    grace = p.delay_grace_days or 0
    ids = [u.id for u in rows]
    open_by = Counter(d.scenario_id for d in db.scalars(select(UatDefect).where(UatDefect.scenario_id.in_(ids), UatDefect.status.in_(DEFECT_OPEN)))) if ids else Counter()
    out = []
    for u in rows:
        d = jsonable_encoder(row_to_dict(u))
        d["is_overdue"] = scenario_overdue(u, as_of, grace)
        d["open_defects"] = open_by.get(u.id, 0)
        out.append(d)
    out.sort(key=lambda d: (not d["is_overdue"], d["result"] not in ("retest", "blocked"), d["planned_date"] or "9999", d["scenario_id"] or "", d["title"]))
    return {"items": out, "total": len(out)}
