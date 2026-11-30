"""Team chat for each project: the people on the project talk in one thread, tag each other with @, and an Admin can read every project's chat.

Messages are polled by the screen (a new message appears within seconds). Only people who can open the project take part; customers do not (their view of a project is progress, not the
team's working conversation). Removing a message hides it from the team; an Admin still sees what was written."""
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.plan import project_or_404
from app.core.audit import write_audit
from app.core.deps import accessible_project_ids, get_db, internal_only, require, require_account_type
from app.core.escalation import notify
from app.db.base import utcnow
from app.models import ChatMessage, ChatRead, Project, User

router = APIRouter()  # /projects/{project_id}/chat
admin_router = APIRouter()  # /chats  (Admin only)
MAX_BODY = 2000


def _aware(dt: datetime) -> datetime:
    return dt.replace(tzinfo=dt.tzinfo or timezone.utc)


def _parse(v: Optional[str]) -> Optional[datetime]:
    if not v:
        return None
    try:
        return _aware(datetime.fromisoformat(v.replace("Z", "+00:00")))
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Not a valid time")


def _eligible(db: Session, u: User | None, project_id: uuid.UUID) -> bool:
    if u is None or u.status != "ACTIVE" or u.account_type == "customer":
        return False
    allowed = accessible_project_ids(db, u)
    return allowed is None or project_id in allowed


def _out(db: Session, rows: list[ChatMessage], me: User, admin_view: bool = False) -> list[dict]:
    ids: set[uuid.UUID] = {r.author_id for r in rows if r.author_id}
    for r in rows:
        for m in r.mentions or []:
            try:
                ids.add(uuid.UUID(str(m)))
            except ValueError:
                pass
    names = {u.id: u.full_name for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}
    out = []
    for r in rows:
        removed = r.deleted_at is not None
        show = admin_view or not removed
        mentions = []
        for m in r.mentions or []:
            try:
                mid = uuid.UUID(str(m))
            except ValueError:
                continue
            mentions.append({"id": str(mid), "name": names.get(mid, "someone")})
        out.append({"id": str(r.id), "at": _aware(r.created_at).isoformat(), "author": {"id": str(r.author_id) if r.author_id else None, "name": names.get(r.author_id, "Someone") if r.author_id else "Someone"},
                    "body": r.body if show else "", "mentions": mentions if show else [], "mine": r.author_id == me.id, "deleted": removed,
                    "deleted_at": _aware(r.deleted_at).isoformat() if r.deleted_at else None})
    return out


def _page(db: Session, project_id: uuid.UUID, before: Optional[datetime], after: Optional[datetime], size: int) -> tuple[list[ChatMessage], bool]:
    stmt = select(ChatMessage).where(ChatMessage.project_id == project_id)
    if after is not None:
        rows = list(db.scalars(stmt.where(ChatMessage.created_at > after).order_by(ChatMessage.created_at).limit(200)))
        return rows, False
    if before is not None:
        stmt = stmt.where(ChatMessage.created_at < before)
    rows = list(db.scalars(stmt.order_by(ChatMessage.created_at.desc()).limit(size + 1)))
    more = len(rows) > size
    return list(reversed(rows[:size])), more


# ------------------------------------------------------------------ the project's own chat
@router.get("/{project_id}/chat")
def read_chat(project_id: uuid.UUID, before: Optional[str] = None, after: Optional[str] = None, size: int = Query(50, ge=1, le=100), db: Session = Depends(get_db),
              user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    """The latest messages, oldest first. `before` pages back to older ones; `after` returns only what is newer (the screen polls with it)."""
    project_or_404(db, user, project_id)
    rows, more = _page(db, project_id, _parse(before), _parse(after), size)
    return {"items": _out(db, rows, user), "has_more": more}


@router.get("/{project_id}/chat/people")
def chat_people(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    """Who can be tagged with @: the people on the project who can open it (not customers)."""
    from app.api.hierarchy import team_users

    p = project_or_404(db, user, project_id)
    return {"items": [{"id": str(u.id), "name": u.full_name, "designation": u.designation} for u in team_users(db, p) if _eligible(db, u, project_id)]}


class SendIn(BaseModel):
    body: str = Field(min_length=1, max_length=MAX_BODY)
    mentions: list[uuid.UUID] = Field(default_factory=list, max_length=20)


@router.post("/{project_id}/chat", status_code=status.HTTP_201_CREATED)
def send(project_id: uuid.UUID, body: SendIn, db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    project = project_or_404(db, user, project_id)
    text = body.body.strip()
    if not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Write a message first")
    tagged: list[User] = []
    for uid in dict.fromkeys(body.mentions):
        u = db.get(User, uid)
        if not _eligible(db, u, project_id):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "You can only tag people who are on this project")
        tagged.append(u)
    m = ChatMessage(project_id=project_id, author_id=user.id, body=text, mentions=[str(u.id) for u in tagged])
    db.add(m)
    db.flush()
    for u in tagged:
        if u.id != user.id:
            notify(db, u, "mention", f"{user.full_name or user.email} mentioned you in the {project.code} chat", text[:300], f"/projects/{project_id}?tab=Chat", project_id)
    seen = db.get(ChatRead, (user.id, project_id))  # writing counts as having read everything so far
    if seen is None:
        db.add(ChatRead(user_id=user.id, project_id=project_id, last_read_at=utcnow()))
    else:
        seen.last_read_at = utcnow()
    db.commit()
    return _out(db, [m], user)[0]


@router.post("/{project_id}/chat/read")
def mark_read(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    project_or_404(db, user, project_id)
    row = db.get(ChatRead, (user.id, project_id))
    if row is None:
        db.add(ChatRead(user_id=user.id, project_id=project_id, last_read_at=utcnow()))
    else:
        row.last_read_at = utcnow()
    db.commit()
    return {"ok": True}


@router.get("/{project_id}/chat/unread")
def unread(project_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    """How many messages from others since I last read, and how many of them tag me."""
    project_or_404(db, user, project_id)
    row = db.get(ChatRead, (user.id, project_id))
    stmt = select(ChatMessage).where(ChatMessage.project_id == project_id, ChatMessage.deleted_at.is_(None), or_(ChatMessage.author_id != user.id, ChatMessage.author_id.is_(None)))
    if row is not None:
        stmt = stmt.where(ChatMessage.created_at > row.last_read_at)
    rows = list(db.scalars(stmt.limit(100)))
    me = str(user.id)
    return {"unread": len(rows), "mentions": sum(1 for r in rows if me in (r.mentions or []))}


@router.delete("/{project_id}/chat/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove(project_id: uuid.UUID, message_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("projects:read")), _: User = Depends(internal_only)):
    project_or_404(db, user, project_id)
    m = db.get(ChatMessage, message_id)
    if m is None or m.project_id != project_id or m.deleted_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    if m.author_id != user.id and not user.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can remove your own messages")
    m.deleted_at, m.deleted_by = utcnow(), user.id
    write_audit(db, user, "chat_delete", "chat_message", m.id, before={"project_id": str(project_id), "body": m.body[:200]}, project_id=project_id)
    db.commit()


# ------------------------------------------------------------------ the Admin's view of every chat
@admin_router.get("")
def all_chats(q: Optional[str] = None, db: Session = Depends(get_db), admin: User = Depends(require_account_type("admin"))):
    """Every project that has a chat: how many messages, the latest one, and who has been writing."""
    last = {pid: (n, at) for pid, n, at in db.execute(select(ChatMessage.project_id, func.count(), func.max(ChatMessage.created_at)).group_by(ChatMessage.project_id))}
    projects = {p.id: p for p in db.scalars(select(Project).where(Project.id.in_(list(last))))} if last else {}
    out = []
    for pid, (n, at) in last.items():
        p = projects.get(pid)
        if p is None or (q and q.lower() not in f"{p.code} {p.name}".lower()):
            continue
        m = db.scalar(select(ChatMessage).where(ChatMessage.project_id == pid).order_by(ChatMessage.created_at.desc()).limit(1))
        who = db.get(User, m.author_id).full_name if m and m.author_id and db.get(User, m.author_id) else "Someone"
        people = db.scalar(select(func.count(func.distinct(ChatMessage.author_id))).where(ChatMessage.project_id == pid)) or 0
        out.append({"project": {"id": str(pid), "code": p.code, "name": p.name}, "messages": n, "people": people, "last_at": _aware(at).isoformat(), "last_who": who, "last_preview": (m.body[:120] if m else "")})
    out.sort(key=lambda x: x["last_at"], reverse=True)
    return {"items": out}


@admin_router.get("/search")
def search_chats(q: str = Query(min_length=2, max_length=80), db: Session = Depends(get_db), admin: User = Depends(require_account_type("admin"))):
    like = "%" + q.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"
    rows = list(db.scalars(select(ChatMessage).where(ChatMessage.body.ilike(like, escape="\\")).order_by(ChatMessage.created_at.desc()).limit(100)))
    projects = {p.id: p for p in db.scalars(select(Project).where(Project.id.in_({r.project_id for r in rows})))} if rows else {}
    items = _out(db, rows, admin, admin_view=True)
    for it, r in zip(items, rows):
        p = projects.get(r.project_id)
        it["project"] = {"id": str(r.project_id), "code": p.code if p else "?", "name": p.name if p else ""}
    return {"items": items}


@admin_router.get("/{project_id}")
def one_chat(project_id: uuid.UUID, before: Optional[str] = None, size: int = Query(100, ge=1, le=200), db: Session = Depends(get_db), admin: User = Depends(require_account_type("admin"))):
    """The whole thread of one project, removed messages included (marked), read-only."""
    p = db.get(Project, project_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    rows, more = _page(db, project_id, _parse(before), None, size)
    return {"project": {"id": str(p.id), "code": p.code, "name": p.name}, "items": _out(db, rows, admin, admin_view=True), "has_more": more}
