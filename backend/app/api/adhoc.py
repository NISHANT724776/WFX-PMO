"""Ad-hoc tasks: made from My tasks, outside any project. Anyone can be put on one (no team needed).

People on a task: assigned (does it), responsible (answers for it), notification (kept informed). Everyone on it, and whoever made it, can see it;
the maker, the assigned and the responsible people can change it. Files are kept with the task."""
import uuid
from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.workspace import ALLOWED_EXT, _clean_name
from app.config import get_settings
from app.core.audit import write_audit
from app.core.deps import current_user, get_db
from app.core.escalation import notify
from app.core.storage import get_storage
from app.models import AdhocFile, AdhocTask, User

router = APIRouter()  # /my/adhoc
ROLES = ("assignee_ids", "responsible_ids", "notification_ids")


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    assignee_ids: list[uuid.UUID] = Field(default=[], max_length=50)
    responsible_ids: list[uuid.UUID] = Field(default=[], max_length=50)
    notification_ids: list[uuid.UUID] = Field(default=[], max_length=50)
    planned_date: Optional[date] = None
    revised_date: Optional[date] = None
    actual_date: Optional[date] = None
    remarks: Optional[str] = Field(None, max_length=4000)


class TaskPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    assignee_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    responsible_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    notification_ids: Optional[list[uuid.UUID]] = Field(None, max_length=50)
    planned_date: Optional[date] = None
    revised_date: Optional[date] = None
    actual_date: Optional[date] = None
    remarks: Optional[str] = Field(None, max_length=4000)
    status: Optional[str] = Field(None, pattern="^(open|done)$")
    closing_remarks: Optional[str] = Field(None, max_length=2000)  # added under the remarks when the task is closed


def _ids(xs) -> list[str]:
    return [str(x) for x in (xs or [])]


def _people(t: AdhocTask) -> set[str]:
    return {*_ids(t.assignee_ids), *_ids(t.responsible_ids), *_ids(t.notification_ids)}


def _sees(t: AdhocTask, u: User) -> bool:
    return u.is_admin or str(t.created_by) == str(u.id) or str(u.id) in _people(t)


def _edits(t: AdhocTask, u: User) -> bool:
    return u.is_admin or str(t.created_by) == str(u.id) or str(u.id) in {*_ids(t.assignee_ids), *_ids(t.responsible_ids)}


def _check_users(db: Session, ids: list[uuid.UUID]) -> None:
    for uid in ids:
        u = db.get(User, uid)
        if u is None or u.status != "ACTIVE":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Only active users can be put on a task")


def _out(db: Session, t: AdhocTask, me: User, files: int | None = None) -> dict:
    names = {str(u.id): u.full_name for u in db.scalars(select(User).where(User.id.in_([uuid.UUID(x) for x in _people(t) | ({str(t.created_by)} if t.created_by else set())])))} if (_people(t) or t.created_by) else {}
    ppl = lambda xs: [{"id": x, "name": names.get(x, "someone")} for x in _ids(xs)]  # noqa: E731
    late = t.status != "done" and (t.revised_date or t.planned_date) is not None and (t.revised_date or t.planned_date) < date.today()
    return {"id": str(t.id), "title": t.title, "assignees": ppl(t.assignee_ids), "responsible": ppl(t.responsible_ids), "notification": ppl(t.notification_ids),
            "planned_date": t.planned_date, "revised_date": t.revised_date, "actual_date": t.actual_date, "remarks": t.remarks, "status": t.status, "is_late": late,
            "created_by": {"id": str(t.created_by), "name": names.get(str(t.created_by), "someone")} if t.created_by else None, "created_at": t.created_at,
            "files": files if files is not None else len(list(db.scalars(select(AdhocFile.id).where(AdhocFile.task_id == t.id)))),
            "can_edit": _edits(t, me), "mine": str(me.id) in {*_ids(t.assignee_ids), *_ids(t.responsible_ids)}}


def _tell(db: Session, t: AdhocTask, actor: User, ids: set[str], what: str) -> None:
    for uid in ids - {str(actor.id)}:
        u = db.get(User, uuid.UUID(uid))
        if u is not None and u.status == "ACTIVE":
            notify(db, u, "assignment", f"{actor.full_name} {what}: {t.title}"[:300], (t.remarks or "")[:500], "/my-tasks", None)


def _task(db: Session, tid: uuid.UUID, me: User) -> AdhocTask:
    t = db.get(AdhocTask, tid)
    if t is None or not _sees(t, me):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return t


@router.get("/people")
def people(db: Session = Depends(get_db), me: User = Depends(current_user)):
    """Everyone active, so a task can go to anyone without picking a team first."""
    return {"items": [{"id": str(u.id), "name": u.full_name, "designation": u.designation, "account_type": u.account_type}
                      for u in db.scalars(select(User).where(User.status == "ACTIVE").order_by(User.full_name))]}


@router.get("")
def list_tasks(include_done: bool = False, db: Session = Depends(get_db), me: User = Depends(current_user)):
    rows = [t for t in db.scalars(select(AdhocTask).order_by(AdhocTask.created_at.desc()).limit(1000)) if _sees(t, me) and (include_done or t.status != "done")]
    return {"items": [_out(db, t, me) for t in rows]}


@router.post("", status_code=status.HTTP_201_CREATED)
def create(body: TaskIn, db: Session = Depends(get_db), me: User = Depends(current_user)):
    _check_users(db, [*body.assignee_ids, *body.responsible_ids, *body.notification_ids])
    t = AdhocTask(title=body.title.strip(), created_by=me.id, assignee_ids=_ids(body.assignee_ids), responsible_ids=_ids(body.responsible_ids), notification_ids=_ids(body.notification_ids),
                  planned_date=body.planned_date, revised_date=body.revised_date, actual_date=body.actual_date, remarks=(body.remarks or "").strip() or None,
                  status="done" if body.actual_date else "open")
    db.add(t)
    db.flush()
    _tell(db, t, me, _people(t), "gave you a task")
    write_audit(db, me, "create", "adhoc_task", t.id, after={"title": t.title})
    db.commit()
    return _out(db, t, me, 0)


@router.patch("/{tid}")
def update(tid: uuid.UUID, body: TaskPatch, db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    if not _edits(t, me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the maker, the assigned or the responsible people can change this task")
    data = body.model_dump(exclude_unset=True)
    before = _people(t)
    for k in ROLES:
        if k in data:
            _check_users(db, data[k] or [])
            data[k] = _ids(data[k])
    closing = (data.pop("closing_remarks", None) or "").strip()
    was = t.status
    for k, v in data.items():
        setattr(t, k, v.strip() if isinstance(v, str) and k in ("title", "remarks") else v)
    if t.status == "done" and was != "done":
        if not t.actual_date:
            t.actual_date = date.today()
        if closing:
            t.remarks = f"{t.remarks}\n{closing}" if t.remarks else closing
        _tell(db, t, me, _people(t) | ({str(t.created_by)} if t.created_by else set()), "closed")
    elif t.status == "open" and was == "done":
        t.actual_date = data.get("actual_date")
    new = _people(t) - before
    if new:
        _tell(db, t, me, new, "gave you a task")
    write_audit(db, me, "update", "adhoc_task", t.id, after={"title": t.title, **{k: str(v) for k, v in data.items()}})
    db.commit()
    return _out(db, t, me)


@router.delete("/{tid}", status_code=status.HTTP_204_NO_CONTENT)
def delete(tid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    if not (me.is_admin or str(t.created_by) == str(me.id)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the maker can delete this task")
    write_audit(db, me, "delete", "adhoc_task", t.id, before={"title": t.title})
    db.delete(t)
    db.commit()


@router.get("/{tid}/files")
def files(tid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    return {"items": [{"id": str(f.id), "filename": f.filename, "size_bytes": f.size_bytes, "created_at": f.created_at} for f in db.scalars(select(AdhocFile).where(AdhocFile.task_id == t.id).order_by(AdhocFile.created_at))]}


@router.post("/{tid}/files", status_code=status.HTTP_201_CREATED)
async def upload(tid: uuid.UUID, file: UploadFile = File(...), db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    name = _clean_name(file.filename or "")
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    if ext not in ALLOWED_EXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"File type '{ext or 'none'}' is not allowed")
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File is larger than {get_settings().max_upload_mb} MB")
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is empty")
    f = AdhocFile(task_id=t.id, filename=name, content_type=file.content_type, size_bytes=len(data), storage_name=get_storage().save(data, ext), uploaded_by=me.id)
    db.add(f)
    db.flush()
    write_audit(db, me, "attach", "adhoc_task", t.id, after={"filename": name})
    db.commit()
    return {"id": str(f.id), "filename": f.filename, "size_bytes": f.size_bytes}


@router.get("/{tid}/files/{fid}")
def download(tid: uuid.UUID, fid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    f = db.get(AdhocFile, fid)
    if f is None or f.task_id != t.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    path = get_storage().path(f.storage_name)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The stored file is missing")
    return FileResponse(path, media_type="application/octet-stream", filename=f.filename, headers={"X-Content-Type-Options": "nosniff"})


@router.delete("/{tid}/files/{fid}", status_code=status.HTTP_204_NO_CONTENT)
def remove_file(tid: uuid.UUID, fid: uuid.UUID, db: Session = Depends(get_db), me: User = Depends(current_user)):
    t = _task(db, tid, me)
    if not _edits(t, me):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You cannot change this task")
    f = db.get(AdhocFile, fid)
    if f is None or f.task_id != t.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    db.delete(f)
    db.commit()
