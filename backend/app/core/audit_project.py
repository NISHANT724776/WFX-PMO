"""Which project an audit row belongs to, so one project's log can be read quickly. Used when a row is written and when old rows are filled in."""
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.base import Base

# the audit rows of a detail grid are filed under the TASK they belong to (entity_id = the task), so a task's detail history is one indexed lookup
VIA_WORK_ITEM = {"task_detail_row", "task_detail_sheet"}
NOT_PROJECT_DATA = {"user", "customer", "product", "location", "department", "hierarchy_team", "custom_field_definition", "milestone_template", "flex_values", "dashboard", "report", "dashboard_layout"}


def _table(entity_type: str):
    for name in (entity_type + "s", entity_type[:-1] + "ies" if entity_type.endswith("y") else None, entity_type + "es"):
        if name and name in Base.metadata.tables:
            return Base.metadata.tables[name]
    return None


def project_of(db: Session, entity_type: str, entity_id, before: dict | None = None, after: dict | None = None) -> uuid.UUID | None:
    for d in (after or {}, before or {}):
        pid = d.get("project_id") if isinstance(d, dict) else None
        if pid:
            try:
                return uuid.UUID(str(pid))
            except ValueError:
                pass
    if entity_type == "project":
        try:
            return uuid.UUID(str(entity_id))
        except (ValueError, TypeError):
            return None
    if entity_type in NOT_PROJECT_DATA or entity_id is None:
        return None
    t = Base.metadata.tables["work_items"] if entity_type in VIA_WORK_ITEM else _table(entity_type)
    if t is None or "project_id" not in t.c or "id" not in t.c:
        return None
    try:
        return db.scalar(select(t.c.project_id).where(t.c.id == uuid.UUID(str(entity_id))))
    except (ValueError, TypeError):
        return None
