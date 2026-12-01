"""Project versions: before an overwrite import replaces a project's plan, everything the plan is made of is copied into a numbered version, then removed."""
import uuid
from typing import Any

from fastapi.encoders import jsonable_encoder
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.db.base import Base
from app.models import ProjectPhase, ProjectVersion, User
from app.models.canonical import WorkItem


def _plan(db: Session, project_id: uuid.UUID) -> list[tuple[Any, Any]]:
    """(table, condition) for every row the plan is made of, children before parents: tasks and milestones, their people, dependencies, detail lines, approvals and so on."""
    kids: dict[str, list[tuple[Any, Any]]] = {}
    for t in Base.metadata.tables.values():
        for fk in t.foreign_keys:
            kids.setdefault(fk.column.table.name, []).append((t, fk))
    out: list[tuple[Any, Any]] = []
    seen: set[str] = set()

    def walk(table, cond):
        for child, fk in kids.get(table.name, []):
            if child is table or child.name in ("audit_logs", "project_versions"):
                continue
            walk(child, fk.parent.in_(select(fk.column).where(cond)))
        key = f"{table.name}|{str(cond)}"
        if key not in seen:
            seen.add(key)
            out.append((table, cond))

    wi, ph = WorkItem.__table__, ProjectPhase.__table__
    walk(wi, wi.c.project_id == project_id)
    walk(ph, ph.c.project_id == project_id)
    return out


def next_version(db: Session, project_id: uuid.UUID) -> int:
    last = db.scalar(select(func.max(ProjectVersion.version)).where(ProjectVersion.project_id == project_id))
    return 0 if last is None else last + 1


def save_and_clear_plan(db: Session, project_id: uuid.UUID, user: User, filename: str | None) -> ProjectVersion:
    """Copies the project's plan into the next version (0 for the first overwrite, then 1, 2 ...) and removes it, so a fresh plan can be built."""
    steps = _plan(db, project_id)
    snap: dict[str, list[dict]] = {}
    for table, cond in steps:
        rows = db.execute(select(table).where(cond)).mappings().all()
        if rows:
            snap.setdefault(table.name, []).extend(jsonable_encoder(dict(r)) for r in rows)
    summary = {k: len(v) for k, v in snap.items()}
    v = ProjectVersion(project_id=project_id, version=next_version(db, project_id), created_by=user.id, created_by_name=user.full_name, source_filename=(filename or "")[:300] or None, summary=summary, snapshot=snap)
    db.add(v)
    db.flush()
    for table, cond in steps:
        db.execute(delete(table).where(cond))
    db.flush()
    return v
