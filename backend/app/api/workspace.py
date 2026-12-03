"""Comments and attachments on any managed record, and the actions that move a Needs-Attention action item along."""
import re
import uuid
from datetime import date, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.lifecycle import MANAGED, load, spec_for
from app.api.plan import project_or_404
from app.api.records import _out, monday_of
from app.config import get_settings
from app.core.audit import row_to_dict, write_audit
from app.core.deps import get_db, require
from app.core.storage import get_storage
from app.db.base import utcnow
from app.models import AuditLog, Notification, Product, ProjectPhase, User, WorkItemPerson
from app.models.canonical import WorkItem
from app.models.workspace import ActionItem, Attachment, Comment, WeekPlanItem

router = APIRouter()

# deliberately short: documents, spreadsheets, decks, images, plain text and archives. No executables or scripts.
ALLOWED_EXT = {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".ppt", ".pptx", ".txt", ".png", ".jpg", ".jpeg", ".gif", ".zip", ".msg", ".eml"}


def _target(db: Session, user: User, project_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID):
    project = project_or_404(db, user, project_id)
    if entity_type == "project":  # a file for the whole project (Files tab → Add)
        if entity_id != project_id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
        return project
    if entity_type == "detail_row":  # a line of a task's detailed view: files and remarks live on the line itself
        from app.models import TaskDetailRow, TaskDetailSheet

        r = db.get(TaskDetailRow, entity_id)
        s = db.get(TaskDetailSheet, r.sheet_id) if r is not None else None
        if s is None or s.project_id != project_id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Line not found")
        return r
    return load(db, spec_for(entity_type), project_id, entity_id)


def _comment_out(c: Comment) -> dict:
    return jsonable_encoder({"id": c.id, "entity_type": c.entity_type, "entity_id": c.entity_id, "body": c.body, "author_email": c.author_email, "created_at": c.created_at})


def _attachment_out(a: Attachment) -> dict:
    return jsonable_encoder({"id": a.id, "entity_type": a.entity_type, "entity_id": a.entity_id, "filename": a.filename, "content_type": a.content_type,
                             "size_bytes": a.size_bytes, "note": a.note, "uploaded_by_email": a.uploaded_by_email, "created_at": a.created_at})


# ------------------------------------------------------------------ comments
class CommentIn(BaseModel):
    entity_type: str
    entity_id: uuid.UUID
    body: str = Field(min_length=1, max_length=4000)
    mentions: list[uuid.UUID] = Field(default_factory=list, max_length=20)  # people tagged with @ in the text


@router.get("/{project_id}/comments")
def list_comments(project_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    _target(db, user, project_id, entity_type, entity_id)
    rows = db.scalars(select(Comment).where(Comment.project_id == project_id, Comment.entity_type == entity_type, Comment.entity_id == entity_id)
                      .order_by(Comment.created_at, Comment.id)).all()
    return [_comment_out(c) for c in rows]


@router.post("/{project_id}/comments", status_code=status.HTTP_201_CREATED)
def add_comment(project_id: uuid.UUID, body: CommentIn, db: Session = Depends(get_db), user: User = Depends(require("comments:write"))):
    _target(db, user, project_id, body.entity_type, body.entity_id)
    text = body.body.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Comment is empty")
    c = Comment(project_id=project_id, entity_type=body.entity_type, entity_id=body.entity_id, body=text, author_id=user.id, author_email=user.email)
    db.add(c)
    db.flush()
    write_audit(db, user, "comment", body.entity_type, body.entity_id, after={"comment_id": str(c.id), "body": text[:200]})
    _tell_about_comment(db, user, project_id, body, text)
    db.commit()
    return _comment_out(c)


def _tell_about_comment(db: Session, author: User, project_id: uuid.UUID, body: CommentIn, text: str) -> None:
    """People tagged with @ get a notification and an e-mail; people following the task get an in-app notification. Never the author."""
    from app.core.deps import accessible_project_ids
    from app.core.escalation import notify

    title = None
    if body.entity_type == "work_item":
        w = db.get(WorkItem, body.entity_id)
        title = w.title if w is not None else None
    what = f"\u201c{title}\u201d" if title else "a record"
    link = f"/projects/{project_id}?tab=Plan&task={body.entity_id}" if body.entity_type == "work_item" else f"/projects/{project_id}"
    who = author.full_name or author.email
    told: set[uuid.UUID] = {author.id}
    for uid in dict.fromkeys(body.mentions):
        u = db.get(User, uid)
        allowed = accessible_project_ids(db, u) if u is not None else set()
        if u is None or u.status != "ACTIVE" or (allowed is not None and project_id not in allowed) or uid in told:
            continue
        told.add(uid)
        notify(db, u, "mention", f"{who} mentioned you on {what}", text[:300], link, project_id, body.entity_id if body.entity_type == "work_item" else None)
    if body.entity_type == "work_item":
        followers = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == body.entity_id)))
        for uid in followers - told:
            from app.core import notify_prefs
            from app.db.base import utcnow

            quiet = not notify_prefs.wants(notify_prefs.load(db, uid), "comment", "app")  # muted in the app: kept, no badge
            db.add(Notification(user_id=uid, kind="comment", title=f"{who} commented on {what}", body=text[:300], link=link, project_id=project_id, work_item_id=body.entity_id, read_at=utcnow() if quiet else None))


@router.delete("/{project_id}/comments/{cid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_comment(project_id: uuid.UUID, cid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:write"))):
    project_or_404(db, user, project_id)
    c = db.get(Comment, cid)
    if c is None or c.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Comment not found")
    if c.author_id != user.id and "projects:write" not in user.permission_codes:  # your own comment, or an editor of the project
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the author or a project editor can remove a comment")
    write_audit(db, user, "comment_delete", c.entity_type, c.entity_id, before=row_to_dict(c))
    db.delete(c)
    db.commit()


# ------------------------------------------------------------------ attachments
def _clean_name(name: str) -> str:
    name = re.sub(r"[\\/\x00-\x1f]", "_", (name or "file").split("/")[-1].split("\\")[-1]).strip().strip(".")
    return (name or "file")[:200]


@router.get("/{project_id}/attachments")
def list_attachments(project_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    _target(db, user, project_id, entity_type, entity_id)
    rows = db.scalars(select(Attachment).where(Attachment.project_id == project_id, Attachment.entity_type == entity_type, Attachment.entity_id == entity_id)
                      .order_by(Attachment.created_at, Attachment.id)).all()
    return [_attachment_out(a) for a in rows]


@router.post("/{project_id}/attachments", status_code=status.HTTP_201_CREATED)
async def upload_attachment(project_id: uuid.UUID, entity_type: str = Form(...), entity_id: uuid.UUID = Form(...), note: str | None = Form(None),
                            file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(require("comments:write"))):
    _target(db, user, project_id, entity_type, entity_id)
    filename = _clean_name(file.filename or "")
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    if ext not in ALLOWED_EXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"File type '{ext or 'none'}' is not allowed. Allowed: {', '.join(sorted(ALLOWED_EXT))}")
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"File is larger than {get_settings().max_upload_mb} MB")
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "File is empty")
    name = get_storage().save(data, ext)
    a = Attachment(project_id=project_id, entity_type=entity_type, entity_id=entity_id, filename=filename, content_type=file.content_type,
                   size_bytes=len(data), storage_name=name, note=(note or "").strip()[:300] or None, uploaded_by=user.id, uploaded_by_email=user.email)
    db.add(a)
    db.flush()
    write_audit(db, user, "attach", entity_type, entity_id, after={"attachment_id": str(a.id), "filename": filename, "size_bytes": len(data)})
    db.commit()
    return _attachment_out(a)


@router.get("/{project_id}/attachments/{aid}/download")
def download_attachment(project_id: uuid.UUID, aid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    project_or_404(db, user, project_id)
    a = db.get(Attachment, aid)
    if a is None or a.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    path = get_storage().path(a.storage_name)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The stored file is missing")
    # always a download, never rendered in the browser
    return FileResponse(path, media_type="application/octet-stream", filename=a.filename, headers={"X-Content-Type-Options": "nosniff"})


PREVIEWABLE = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8"}


@router.get("/{project_id}/attachments/{aid}/preview")
def preview_attachment(project_id: uuid.UUID, aid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    """Shows an image, a PDF or a text file in the browser. Only these safe types are ever served inline; everything else must be downloaded."""
    project_or_404(db, user, project_id)
    a = db.get(Attachment, aid)
    if a is None or a.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    ext = ("." + a.filename.rsplit(".", 1)[-1].lower()) if "." in a.filename else ""
    if ext not in PREVIEWABLE:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "There is no preview for this type of file. Download it instead.")
    path = get_storage().path(a.storage_name)
    if not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The stored file is missing")
    headers = {"X-Content-Type-Options": "nosniff", "Content-Disposition": "inline", "Cache-Control": "private, no-store"}
    if ext != ".pdf":
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"
    return FileResponse(path, media_type=PREVIEWABLE[ext], headers=headers)


@router.delete("/{project_id}/attachments/{aid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(project_id: uuid.UUID, aid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("comments:write"))):
    project_or_404(db, user, project_id)
    a = db.get(Attachment, aid)
    if a is None or a.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    if a.uploaded_by != user.id and "projects:write" not in user.permission_codes:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the uploader or a project editor can remove an attachment")
    write_audit(db, user, "detach", a.entity_type, a.entity_id, before=row_to_dict(a))
    get_storage().delete(a.storage_name)
    db.delete(a)
    db.commit()


# ------------------------------------------------------------------ action items: escalate / resolve / reopen
class Reason(BaseModel):
    reason: str = Field(min_length=3, max_length=2000)
    to: str | None = Field(None, max_length=150)  # escalate only: who it goes to


def _action(db: Session, user: User, project_id: uuid.UUID, rid: uuid.UUID) -> ActionItem:
    project_or_404(db, user, project_id)
    o = db.get(ActionItem, rid)
    if o is None or o.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Action not found")
    return o


def _finish(db: Session, user: User, project_id: uuid.UUID, o: ActionItem, verb: str, before: dict, action: str) -> dict:
    o.last_action, o.last_action_by, o.last_action_at = verb, user.email, utcnow()
    write_audit(db, user, action, "action_item", o.id, before=before, after=row_to_dict(o))
    db.commit()
    return _out(MANAGED["action_item"], o, date.today(), project_or_404(db, user, project_id).delay_grace_days or 0)


@router.post("/{project_id}/records/action-items/{rid}/escalate")
def escalate(project_id: uuid.UUID, rid: uuid.UUID, body: Reason, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    o = _action(db, user, project_id, rid)
    if o.status == "resolved":
        raise HTTPException(status.HTTP_409_CONFLICT, "A resolved action cannot be escalated; reopen it first")
    before = row_to_dict(o)
    o.status, o.escalation_level = "escalated", (o.escalation_level or 0) + 1
    o.escalated_to, o.escalated_at, o.escalation_reason = (body.to or o.escalated_to), utcnow(), body.reason.strip()
    return _finish(db, user, project_id, o, f"Escalated (level {o.escalation_level}): {body.reason.strip()}"[:300], before, "escalated")


@router.post("/{project_id}/records/action-items/{rid}/resolve")
def resolve(project_id: uuid.UUID, rid: uuid.UUID, body: Reason, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    o = _action(db, user, project_id, rid)
    if o.status == "resolved":
        raise HTTPException(status.HTTP_409_CONFLICT, "Already resolved")
    before = row_to_dict(o)
    o.status, o.resolved_at, o.resolved_by_email, o.resolution_note = "resolved", utcnow(), user.email, body.reason.strip()
    return _finish(db, user, project_id, o, f"Resolved: {body.reason.strip()}"[:300], before, "resolved")


@router.post("/{project_id}/records/action-items/{rid}/reopen")
def reopen(project_id: uuid.UUID, rid: uuid.UUID, body: Reason, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    o = _action(db, user, project_id, rid)
    if o.status != "resolved":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a resolved action can be reopened")
    before = row_to_dict(o)
    o.status, o.reopen_count = "open", (o.reopen_count or 0) + 1  # the earlier resolution stays in the audit log
    o.resolved_at, o.resolved_by_email, o.resolution_note = None, None, None
    return _finish(db, user, project_id, o, f"Reopened: {body.reason.strip()}"[:300], before, "reopened")


# ------------------------------------------------------------------ week plan: move an activity to another week
class MoveWeek(BaseModel):
    week_start: date | None = None  # the Monday of the new week
    weeks: int | None = Field(None, ge=-52, le=52)  # or: shift by this many weeks


@router.post("/{project_id}/records/week-plan-items/{rid}/move")
def move_week(project_id: uuid.UUID, rid: uuid.UUID, body: MoveWeek, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    """Moves the activity to another Monday-Sunday week. The target date moves with it, keeping its weekday."""
    project = project_or_404(db, user, project_id)
    o = db.get(WeekPlanItem, rid)
    if o is None or o.project_id != project_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Activity not found")
    if (body.week_start is None) == (body.weeks is None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Send either week_start or weeks")
    new_start = body.week_start if body.week_start else o.week_start + timedelta(weeks=body.weeks)
    if new_start.weekday() != 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Weeks run Monday to Sunday: pick a Monday")
    if new_start == o.week_start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "It is already in that week")
    before = row_to_dict(o)
    shift = new_start - o.week_start
    o.week_start = new_start
    if o.target_date:
        o.target_date = o.target_date + shift
    write_audit(db, user, "move_week", "week_plan_item", o.id, before=before, after=row_to_dict(o))
    db.commit()
    return _out(MANAGED["week_plan_item"], o, date.today(), project.delay_grace_days or 0)


# ------------------------------------------------------------------ activity feed and following
_QUIET = {"updated_at", "created_at", "sort_order", "match_key", "raw_values", "version", "id", "escalated_at", "escalation_step", "imported_at", "source_file", "import_batch_id",
          "deleted_at", "archived_at", "state", "lifecycle_state", "kind"}
_LABEL = {"title": "name", "status_raw": "status", "status_category": None, "planned_start": "planned start", "planned_finish": "planned finish", "revised_start": "revised start",
          "revised_finish": "revised finish", "actual_start": "actual start", "actual_finish": "actual finish", "responsible_user_id": "responsible person", "notification_user_id": "notification user",
          "phase_id": "milestone", "product_id": "product", "parent_id": "parent task", "delivery_mode": "mode", "owner_name": "owner", "responsible_party": "owner party",
          "percent_complete": "percent complete", "location_label": "location", "location_id": None, "delay_reason": "delay reason", "duration_days": "duration (days)"}


def _activity_rows(db: Session, project_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID, size: int) -> list[dict]:
    rows = db.scalars(select(AuditLog).where(AuditLog.entity_type == entity_type, AuditLog.entity_id == str(entity_id)).order_by(AuditLog.at.desc()).limit(size)).all()
    uids = set()
    for r in rows:
        for d in (r.before or {}, r.after or {}):
            for k in ("responsible_user_id", "notification_user_id"):
                if d.get(k):
                    uids.add(uuid.UUID(str(d[k])))
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(uids)))} if uids else {}
    emails = {r.user_email for r in rows if r.user_email}
    by_email = {u.email: u.full_name for u in db.scalars(select(User).where(User.email.in_(emails)))} if emails else {}
    phases = {str(p.id): p.name for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project_id))}
    products = {str(p.id): p.code for p in db.scalars(select(Product))}

    def show(key: str, v):
        if v in (None, ""):
            return "empty"
        if key in ("responsible_user_id", "notification_user_id"):
            return names.get(uuid.UUID(str(v)), "someone")
        if key == "phase_id":
            return phases.get(str(v), "a milestone")
        if key == "product_id":
            return products.get(str(v), "a product")
        return str(v)

    out = []
    for r in rows:
        who = by_email.get(r.user_email or "", r.user_email or "System")
        item = {"id": str(r.id), "at": r.at.replace(tzinfo=r.at.tzinfo or timezone.utc).isoformat(), "who": who, "action": r.action, "summary": "", "changes": []}
        a, b = r.before or {}, r.after or {}
        if r.action == "update":
            for k in sorted(set(a) | set(b)):
                if k in _QUIET or _LABEL.get(k, k) is None or a.get(k) == b.get(k):
                    continue
                item["changes"].append({"label": _LABEL.get(k, k.replace("_", " ")), "from": show(k, a.get(k)), "to": show(k, b.get(k))})
            if not item["changes"]:
                continue
            item["summary"] = "changed " + ", ".join(c["label"] for c in item["changes"][:3]) + (" and more" if len(item["changes"]) > 3 else "")
        elif r.action == "comment":
            item["summary"] = "commented"
            item["text"] = (b.get("body") or "")[:200]
        elif r.action == "attach":
            item["summary"] = f"attached {b.get('filename', 'a file')}"
        elif r.action == "detach":
            item["summary"] = f"removed {a.get('filename', 'a file')}"
        else:
            item["summary"] = {"create": "created this", "delete": "deleted this", "restore": "restored this", "archive": "archived this", "duplicate": "duplicated this", "comment_delete": "removed a comment", "approval_request": "asked " + str(b.get("approver", "someone")) + " to approve this", "approval_approved": "approved this", "approval_rejected": "rejected this", "approval_cancelled": "withdrew an approval request"}.get(r.action, r.action.replace("_", " "))
        out.append(item)
    return out


@router.get("/{project_id}/activity")
def activity(project_id: uuid.UUID, entity_type: str, entity_id: uuid.UUID, size: int = Query(50, ge=1, le=200), db: Session = Depends(get_db), user: User = Depends(require("comments:read"))):
    """Who did what to a record and when, newest first: changes (old to new), comments, files."""
    _target(db, user, project_id, entity_type, entity_id)
    return {"items": _activity_rows(db, project_id, entity_type, entity_id, size)}


class FollowIn(BaseModel):
    follow: bool


def _follow_state(db: Session, user: User, wid: uuid.UUID) -> dict:
    rows = db.execute(select(WorkItemPerson.user_id, User.full_name).join(User, User.id == WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == wid, WorkItemPerson.kind == "notification")).all()
    return {"following": any(uid == user.id for uid, _ in rows), "count": len(rows), "people": [n for _, n in rows][:8]}


@router.get("/{project_id}/follow/{wid}")
def follow_state(project_id: uuid.UUID, wid: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    _target(db, user, project_id, "work_item", wid)
    return _follow_state(db, user, wid)


@router.put("/{project_id}/follow/{wid}")
def set_follow(project_id: uuid.UUID, wid: uuid.UUID, body: FollowIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read"))):
    """Follow or stop following a task: you are told about its comments. This is the same list as the Plan's 'Notification user' column."""
    w = _target(db, user, project_id, "work_item", wid)
    mine = db.scalar(select(WorkItemPerson).where(WorkItemPerson.work_item_id == wid, WorkItemPerson.user_id == user.id, WorkItemPerson.kind == "notification"))
    if body.follow and mine is None:
        n = db.scalar(select(func.count()).select_from(WorkItemPerson).where(WorkItemPerson.work_item_id == wid, WorkItemPerson.kind == "notification")) or 0
        db.add(WorkItemPerson(work_item_id=wid, user_id=user.id, kind="notification", position=n))
        if w.notification_user_id is None:
            w.notification_user_id = user.id
    elif not body.follow and mine is not None:
        db.delete(mine)
        db.flush()
        if w.notification_user_id == user.id:
            w.notification_user_id = db.scalar(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == wid, WorkItemPerson.kind == "notification").order_by(WorkItemPerson.position))
    db.commit()
    return _follow_state(db, user, wid)
