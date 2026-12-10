"""Product-wise access: a person tagged with product groups (ERP, PLM, PPC... a product's Category in the product master) sees every task
of a project they are on, but changes only the tasks of their own products. Tasks with no product apply to all and stay open to them."""
from __future__ import annotations

import uuid

from fastapi import HTTPException, status


def groups_of(user) -> set[str]:
    return {g.strip().upper() for g in (getattr(user, "product_groups", None) or []) if g and g.strip()}


def _target(rest: list[str]):
    """(model, id) of the task or record a project route changes, or None."""
    def uid(v):
        try:
            return uuid.UUID(v)
        except (ValueError, TypeError):
            return None
    if len(rest) >= 2 and rest[0] == "work-items" and uid(rest[1]):
        from app.models import WorkItem
        return WorkItem, uid(rest[1])
    if len(rest) >= 3 and rest[0] == "records" and uid(rest[2]):
        from app.api.records import SPECS
        spec = SPECS.get(rest[1])
        return (spec.model, uid(rest[2])) if spec else None
    return None


def check(db, user, method: str, path: str) -> None:
    if method in ("GET", "HEAD", "OPTIONS") or user.is_admin:
        return
    mine = groups_of(user)
    if not mine:
        return
    parts = [p for p in path.split("/") if p]
    try:
        rest = parts[parts.index("projects") + 2:]
    except (ValueError, IndexError):
        return
    hit = _target(rest)
    if hit is None:
        return
    model, rid = hit
    if not hasattr(model, "product_id"):
        return
    pid = db.query(model.product_id).filter(model.id == rid).scalar()
    if pid is None:
        return
    from app.models.master import Product
    row = db.query(Product.name, Product.category).filter(Product.id == pid).first()
    group = (row.category or "").strip().upper() if row else ""
    if group and group not in mine:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"This belongs to {row.name} ({group}). You can change only {', '.join(sorted(mine))} work.")
