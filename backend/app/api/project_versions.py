"""The versions a project's plan has had: what an overwrite import replaced, newest last."""
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.deps import get_db, require
from app.models import ProjectVersion, User

router = APIRouter()


def _out(v: ProjectVersion) -> dict:
    s = v.summary or {}
    return {"version": v.version, "created_at": v.created_at.isoformat() if v.created_at else None, "created_by": v.created_by_name, "source": v.source_filename,
            "tasks": s.get("work_items", 0), "milestones": s.get("project_phases", 0), "detail_lines": s.get("task_detail_rows", 0), "rows": s}


@router.get("/{project_id}/versions")
def versions(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    rows = db.scalars(select(ProjectVersion).where(ProjectVersion.project_id == project_id).order_by(ProjectVersion.version)).all()
    return {"items": [_out(v) for v in rows], "next": (rows[-1].version + 1) if rows else 0}


@router.get("/{project_id}/versions/{version}")
def one_version(project_id: uuid.UUID, version: int, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    project_or_404(db, user, project_id)
    v = db.scalar(select(ProjectVersion).where(ProjectVersion.project_id == project_id, ProjectVersion.version == version))
    if v is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found")
    titles = [{"title": r.get("title"), "status": r.get("status_raw") or r.get("status_category")} for r in (v.snapshot or {}).get("work_items", [])][:500]
    return {**_out(v), "tasks_list": titles}
