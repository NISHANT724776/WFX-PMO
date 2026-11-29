"""Project stage, grace days, the detailed view, the RACI matrix and customer-product links."""
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import ensure_project_access, get_db, require
from app.models import Customer, CustomerProduct, Product, Project, ProjectStageHistory, RaciAssignment, User
from app.models.canonical import ProjectPhase, WorkItem
from app.models.governance import RACI_ROLES, RACI_SUBJECTS
from app.modules.dashboards import insight, metrics

router = APIRouter()  # mounted under /projects
customers_router = APIRouter()  # mounted under /customers


def _project(db: Session, user: User, pid: uuid.UUID) -> Project:
    ensure_project_access(db, user, pid)
    p = db.get(Project, pid)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return p


# ------------------------------------------------------------------ detailed view
@router.get("/{project_id}/detailed")
def detailed(project_id: uuid.UUID, as_of: Optional[date] = None, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = _project(db, user, project_id)
    return insight.detailed(db, metrics.load(db, p, as_of or date.today()))


# ------------------------------------------------------------------ stage
class StageIn(BaseModel):
    stage: str = Field(min_length=1, max_length=200)
    note: Optional[str] = Field(None, max_length=1000)


def set_stage(db: Session, user: User | None, p: Project, stage: str, note: str | None = None) -> None:
    stage = stage.strip()
    if p.current_stage == stage:
        return
    p.current_stage = stage
    db.add(ProjectStageHistory(project_id=p.id, stage=stage, note=note, changed_by=user.id if user else None))


@router.get("/{project_id}/stage")
def get_stage(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = _project(db, user, project_id)
    phases = list(db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == p.id).order_by(ProjectPhase.sort_order)))
    snap = metrics.load(db, p, date.today())
    by_phase: dict = {}
    for w in snap.tasks:
        by_phase.setdefault(w.phase_id, []).append(metrics.task_item(snap, w))
    rows = []
    suggested = None
    for ph in phases:
        items = by_phase.get(ph.id, [])
        done = sum(1 for i in items if i["closed"])
        rows.append({"name": ph.name, "total": len(items), "done": done, "pct": round(done / len(items) * 100) if items else 0})
        if suggested is None and items and done < len(items):
            suggested = ph.name  # the first phase that still has open work
    hist = list(db.scalars(select(ProjectStageHistory).where(ProjectStageHistory.project_id == p.id).order_by(ProjectStageHistory.created_at.desc()).limit(30)))
    return {"current": p.current_stage, "suggested": suggested, "phases": rows,
            "history": [{"stage": h.stage, "note": h.note, "at": h.created_at.isoformat()} for h in hist]}


@router.put("/{project_id}/stage")
def put_stage(project_id: uuid.UUID, body: StageIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _project(db, user, project_id)
    before = p.current_stage
    set_stage(db, user, p, body.stage, body.note)
    write_audit(db, user, "update", "project", p.id, before={"current_stage": before}, after={"current_stage": p.current_stage})
    db.commit()
    return {"current": p.current_stage}


# ------------------------------------------------------------------ grace days
class GraceIn(BaseModel):
    phase_id: Optional[uuid.UUID] = None
    work_item_id: Optional[uuid.UUID] = None
    grace_days: Optional[int] = Field(None, ge=0, le=60)  # null clears the override
    delay_reason: Optional[str] = Field(None, max_length=1000)


@router.put("/{project_id}/grace")
def put_grace(project_id: uuid.UUID, body: GraceIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _project(db, user, project_id)
    if bool(body.phase_id) == bool(body.work_item_id):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Give either phase_id or work_item_id")
    if body.phase_id:
        obj = db.get(ProjectPhase, body.phase_id)
        kind = "project_phase"
    else:
        obj = db.get(WorkItem, body.work_item_id)
        kind = "work_item"
    if obj is None or obj.project_id != p.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found in this project")
    before = {"grace_days": obj.grace_days}
    obj.grace_days = body.grace_days
    if kind == "work_item" and "delay_reason" in body.model_fields_set:
        obj.delay_reason = body.delay_reason
    write_audit(db, user, "update", kind, obj.id, before=before, after={"grace_days": obj.grace_days})
    db.commit()
    return {"grace_days": obj.grace_days}


# ------------------------------------------------------------------ RACI
class RaciIn(BaseModel):
    subject_type: str
    subject_id: Optional[uuid.UUID] = None
    role: str
    user_id: Optional[uuid.UUID] = None
    person_name: Optional[str] = Field(None, max_length=150)


def _subjects(db: Session, p: Project) -> list[dict]:
    out = [{"type": "project", "id": None, "label": f"{p.code} · whole project", "stage": None}]
    phases = list(db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == p.id).order_by(ProjectPhase.sort_order)))
    names = {ph.id: ph.name for ph in phases}
    out += [{"type": "phase", "id": str(ph.id), "label": ph.name, "stage": ph.name} for ph in phases]
    items = db.scalars(select(WorkItem).where(WorkItem.project_id == p.id, WorkItem.deleted_at.is_(None), WorkItem.archived_at.is_(None), WorkItem.kind == "milestone").order_by(WorkItem.sort_order).limit(300))
    out += [{"type": "milestone", "id": str(w.id), "label": w.title, "stage": names.get(w.phase_id)} for w in items]
    return out


@router.get("/{project_id}/raci")
def get_raci(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    p = _project(db, user, project_id)
    rows = list(db.scalars(select(RaciAssignment).where(RaciAssignment.project_id == p.id).order_by(RaciAssignment.created_at)))
    from app.api.hierarchy import team_users

    res = team_users(db, p)  # the people on this project; a name can still be typed for someone who is not a user
    subjects = _subjects(db, p)
    key = lambda t, i: f"{t}:{i}"  # noqa: E731
    missing = [s for s in subjects if s["type"] in ("project", "phase") and not any(r.subject_type == s["type"] and (r.subject_id and str(r.subject_id)) == s["id"] and r.role == "A" for r in rows)]
    return {"subjects": subjects, "people": [{"id": str(r.id), "name": r.full_name} for r in res],
            "assignments": [{"id": str(r.id), "subject_type": r.subject_type, "subject_id": str(r.subject_id) if r.subject_id else None, "role": r.role,
                             "user_id": r.person_key[5:] if r.person_key.startswith("user:") else None, "person": r.person_name} for r in rows],
            "no_accountable": [key(s["type"], s["id"]) for s in missing],
            "legend": {"R": "Responsible: does the work", "A": "Accountable: signs it off (one per item)", "C": "Consulted: gives input before", "I": "Informed: told after"}}


@router.put("/{project_id}/raci", status_code=status.HTTP_201_CREATED)
def add_raci(project_id: uuid.UUID, body: RaciIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _project(db, user, project_id)
    if body.role not in RACI_ROLES or body.subject_type not in RACI_SUBJECTS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Role must be R, A, C or I and subject a project, phase, task or milestone")
    if body.subject_type == "project":
        body.subject_id = None
    elif body.subject_id is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "subject_id is required")
    elif body.subject_type == "phase":
        ph = db.get(ProjectPhase, body.subject_id)
        if ph is None or ph.project_id != p.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Phase not found in this project")
    else:
        w = db.get(WorkItem, body.subject_id)
        if w is None or w.project_id != p.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found in this project")
    if body.user_id:
        r = db.get(User, body.user_id)
        if r is None or r.status != "ACTIVE":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Unknown person")
        name, pkey = r.full_name, f"user:{r.id}"
    elif body.person_name and body.person_name.strip():
        name = body.person_name.strip(); pkey = name.lower()
    else:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a person or type a name")
    same = list(db.scalars(select(RaciAssignment).where(RaciAssignment.project_id == p.id, RaciAssignment.subject_type == body.subject_type, RaciAssignment.subject_id == body.subject_id)))
    if any(x.person_key == pkey and x.role == body.role for x in same):
        raise HTTPException(status.HTTP_409_CONFLICT, f"{name} already has role {body.role} here")
    if body.role == "A" and any(x.role == "A" for x in same):
        raise HTTPException(status.HTTP_409_CONFLICT, "There is already an Accountable person here. Remove them first: only one person is accountable.")
    row = RaciAssignment(project_id=p.id, subject_type=body.subject_type, subject_id=body.subject_id, role=body.role, person_name=name, person_key=pkey)
    db.add(row); db.flush()
    write_audit(db, user, "create", "raci", row.id, after={"subject": body.subject_type, "role": body.role, "person": name})
    db.commit()
    return {"id": str(row.id)}


@router.delete("/{project_id}/raci/{rid}", status_code=status.HTTP_204_NO_CONTENT)
def del_raci(project_id: uuid.UUID, rid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    p = _project(db, user, project_id)
    row = db.get(RaciAssignment, rid)
    if row is None or row.project_id != p.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Assignment not found")
    write_audit(db, user, "delete", "raci", row.id, before={"role": row.role, "person": row.person_name})
    db.delete(row)
    db.commit()


# ------------------------------------------------------------------ Excel export of the Summary / Detailed view, with filters
@router.get("/{project_id}/view-export")
def view_export(project_id: uuid.UUID, view: str = "detailed", stage: Optional[str] = None, state: Optional[str] = None, as_of: Optional[date] = None,
                db: Session = Depends(get_db), user: User = Depends(require("dashboards:export"))):
    import io

    from fastapi.responses import Response
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    if view not in ("detailed", "summary"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "view must be detailed or summary")
    p = _project(db, user, project_id)
    snap = metrics.load(db, p, as_of or date.today())
    d = insight.detailed(db, snap)
    rows = [r for r in d["rows"] if (not stage or r["stage"] == stage) and (not state or r["grace_state"] == state)]
    wb = Workbook(); ws = wb.active
    if view == "summary":
        ws.title = "Summary"
        ws.append(["Stage", "Tasks", "Done", "% done", "Approaching delay", "Delayed"])
        for s in d["stages"]:
            if stage and s["stage"] != stage:
                continue
            ws.append([s["stage"], s["total"], s["done"], round(s["done"] / s["total"] * 100) if s["total"] else 0, s["approaching"], s["delayed"]])
    else:
        ws.title = "Detailed"
        ws.append(["Stage", "Task / milestone", "Type", "Owner", "Planned finish", "Revised finish", "Actual finish", "Days late", "Grace allowed", "Grace used", "Grace remaining", "Status", "Reason", "Remarks"])
        label = {"on_track": "On track", "approaching": "Approaching delay", "delayed": "Delayed", "no_date": "No date"}
        for r in rows:
            ws.append([r["stage"], r["title"], r["kind"], r["owner"], r["planned_finish"], r["revised_finish"], r["actual_finish"], r["days_late"], r["grace_allowed"], r["grace_used"], r["grace_remaining"], label[r["grace_state"]], r["reason"], r["remarks"]])
    head = PatternFill("solid", fgColor="1E2A78")
    for c in ws[1]:
        c.fill, c.font, c.alignment = head, Font(bold=True, color="FFFFFF"), Alignment(wrap_text=True)
    ws.freeze_panes = "A2"
    for i in range(1, ws.max_column + 1):
        ws.column_dimensions[chr(64 + i)].width = 22
    buf = io.BytesIO(); wb.save(buf)
    write_audit(db, user, "export", "project", p.id, after={"view": view, "stage": stage, "state": state, "rows": len(rows)})
    db.commit()
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{p.code}_{view}.xlsx"'})
