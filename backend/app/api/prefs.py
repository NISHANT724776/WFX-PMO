"""A person's own screen settings, saved under their login (Plan column order and the like)."""
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import current_user
from app.core.deps import get_db
from app.models import User, UserPref

router = APIRouter()
MAX_BYTES = 8000


class PrefIn(BaseModel):
    value: Any = None


def _key(key: str) -> str:
    if not key or len(key) > 120 or not all(c.isalnum() or c in "._:-" for c in key):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Use letters, numbers and . _ : - in a preference name")
    return key


@router.get("/{key}")
def get_pref(key: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    row = db.scalar(select(UserPref).where(UserPref.user_id == user.id, UserPref.key == _key(key)))
    return {"key": key, "value": row.value if row else None}


@router.put("/{key}")
def put_pref(key: str, body: PrefIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if len(str(body.value)) > MAX_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That setting is too large")
    row = db.scalar(select(UserPref).where(UserPref.user_id == user.id, UserPref.key == _key(key)))
    if row is None:
        row = UserPref(user_id=user.id, key=key)
        db.add(row)
    row.value = body.value
    db.commit()
    return {"key": key, "value": row.value}
