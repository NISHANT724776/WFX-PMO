"""Permission sets: the module x action matrix, editable by whoever holds users.manage. Default-deny: a cell is off unless ticked."""
import re
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import get_db, require
from app.core.permissions import ACTIONS, CATALOGUE, MODULES
from app.models import Permission, Role, User

router = APIRouter()


class SetIn(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    description: Optional[str] = Field(None, max_length=255)
    is_global_scope: bool = False  # sees every project, like a PMO
    cells: list[str] = []
    copy_from: Optional[uuid.UUID] = None


class SetUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=100)
    description: Optional[str] = Field(None, max_length=255)
    is_global_scope: Optional[bool] = None
    cells: Optional[list[str]] = None


def _cells(role: Role) -> list[str]:
    return sorted(p.code for p in role.permissions if "." in p.code)


def _out(db: Session, r: Role) -> dict:
    n = db.scalar(select(func.count()).select_from(User).where(User.role_id == r.id)) or 0
    return {"id": str(r.id), "code": r.code, "name": r.name, "description": r.description, "is_system": r.is_system,
            "is_global_scope": r.is_global_scope, "cells": _cells(r), "user_count": n}


def _check_cells(cells: list[str], actor: User) -> set[str]:
    bad = [c for c in cells if c not in CATALOGUE]
    if bad:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown permission: {bad[0]}")
    mine = actor.permission_codes
    over = [c for c in cells if c not in mine]
    if over:  # nobody can hand out more than they hold themselves
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You cannot grant a permission you do not hold: {over[0]}")
    return set(cells)


def _apply(db: Session, role: Role, cells: set[str]) -> None:
    perms = {p.code: p for p in db.scalars(select(Permission).where(Permission.code.in_(cells)))} if cells else {}
    for c in cells - set(perms):
        perms[c] = Permission(code=c, description=CATALOGUE[c]); db.add(perms[c])
    keep = [p for p in role.permissions if "." not in p.code]  # old-style rows are ignored by the engine; left untouched
    role.permissions = keep + [perms[c] for c in sorted(cells)]


@router.get("/catalogue")
def catalogue(_: User = Depends(require("users:read"))):
    from app.core.permissions import AREAS, SIMPLE_ACTIONS
    return {"actions": [{"key": k, "label": v} for k, v in ACTIONS.items()],
            "modules": [{"key": m, "label": label, "actions": list(acts)} for m, (label, acts) in MODULES.items()],
            # the simple grid the screen shows: each tick stands for the detailed cells listed
            "simple_actions": [{"key": k, "label": ACTIONS[k].split(" /")[0]} for k in SIMPLE_ACTIONS],
            "areas": [{"key": k, "label": label, "hint": hint, "cells": cells} for k, (label, hint, cells) in AREAS.items()]}


@router.get("/sets")
def list_sets(db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    return [_out(db, r) for r in db.scalars(select(Role).order_by(Role.is_system.desc(), Role.name))]


@router.get("/tree")
def access_tree(db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    """Every permission set with the people who hold it and how many personal exceptions each has: the left side of Access and permissions."""
    from app.models import AccessRule

    counts = dict(db.execute(select(AccessRule.user_id, func.count()).group_by(AccessRule.user_id)).all())
    by_set: dict = {}
    for u in db.scalars(select(User).order_by(func.lower(User.full_name))):
        by_set.setdefault(u.role_id, []).append({"id": str(u.id), "full_name": u.full_name, "email": u.email, "account_type": u.account_type,
                                                 "designation": u.designation, "status": u.status, "overrides": 0 if u.is_admin else counts.get(u.id, 0)})
    roles = db.scalars(select(Role).order_by(Role.is_system.desc(), Role.name)).all()
    return [{**{k: v for k, v in _out(db, r).items() if k != "user_count"}, "user_count": len(by_set.get(r.id, [])), "users": by_set.get(r.id, [])} for r in roles]


@router.get("/sets/{set_id}/users")
def set_users(set_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require("users:read"))):
    """The people who hold this set, each with how many personal exceptions sit on top of it (the children in the set -> users tree)."""
    from app.models import AccessRule

    if db.get(Role, set_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Permission set not found")
    counts = dict(db.execute(select(AccessRule.user_id, func.count()).join(User, User.id == AccessRule.user_id)
                             .where(User.role_id == set_id).group_by(AccessRule.user_id)).all())
    users = db.scalars(select(User).where(User.role_id == set_id).order_by(func.lower(User.full_name))).all()
    return [{"id": str(u.id), "full_name": u.full_name, "email": u.email, "account_type": u.account_type, "designation": u.designation,
             "status": u.status, "overrides": 0 if u.is_admin else counts.get(u.id, 0)} for u in users]


@router.post("/sets", status_code=status.HTTP_201_CREATED)
def create_set(body: SetIn, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    cells = set(body.cells)
    if body.copy_from:
        src = db.get(Role, body.copy_from)
        if src is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Permission set to copy not found")
        cells |= set(_cells(src))
    cells = _check_cells(sorted(cells), actor)
    code = "custom_" + (re.sub(r"[^a-z0-9]+", "_", body.name.lower()).strip("_") or "set")
    if db.scalar(select(Role.id).where(Role.code == code)) or db.scalar(select(Role.id).where(func.lower(Role.name) == body.name.strip().lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "A permission set with this name already exists")
    role = Role(code=code, name=body.name.strip(), description=body.description, is_global_scope=body.is_global_scope, is_system=False)
    db.add(role); db.flush()
    _apply(db, role, cells)
    write_audit(db, actor, "create", "permission_set", role.id, after={"name": role.name, "cells": sorted(cells)})
    db.commit()
    return _out(db, role)


@router.put("/sets/{set_id}")
def update_set(set_id: uuid.UUID, body: SetUpdate, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    role = db.get(Role, set_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Permission set not found")
    before = {"name": role.name, "cells": _cells(role), "is_global_scope": role.is_global_scope}
    if role.is_system and (body.name is not None or body.is_global_scope is not None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A built-in set keeps its name and scope; copy it to make a changed version")
    if body.name is not None:
        role.name = body.name.strip()
    if body.description is not None:
        role.description = body.description
    if body.is_global_scope is not None:
        role.is_global_scope = body.is_global_scope
    if body.cells is not None:
        _apply(db, role, _check_cells(body.cells, actor))
    write_audit(db, actor, "update", "permission_set", role.id, before=before, after={"name": role.name, "cells": _cells(role), "is_global_scope": role.is_global_scope})
    db.commit()
    return _out(db, role)


@router.delete("/sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_set(set_id: uuid.UUID, db: Session = Depends(get_db), actor: User = Depends(require("users.manage"))):
    role = db.get(Role, set_id)
    if role is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Permission set not found")
    if role.is_system:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A built-in permission set cannot be deleted")
    if db.scalar(select(func.count()).select_from(User).where(User.role_id == role.id)):
        raise HTTPException(status.HTTP_409_CONFLICT, "Users still have this permission set. Move them to another set first.")
    write_audit(db, actor, "delete", "permission_set", role.id, before={"name": role.name, "cells": _cells(role)})
    db.delete(role)
    db.commit()
