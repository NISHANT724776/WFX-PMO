"""Effective access: one engine for real requests AND the Admin preview.

Order: explicit deny > the most specific allow (project > customer > global) > the person's permission set (template) > default deny.
Admin accounts hold everything and ignore rules. Customer users can never gain a global allow (they stay inside their own customer).
"""
from __future__ import annotations

from app.core.permissions import CATALOGUE, MODULES, all_codes, derive_legacy

CELL_KINDS = ("action", "approval", "assign")  # all three are "module.action" cells; the kind only says which tab they were set on
SCOPES = ("global", "customer", "project")
FIELD_MODES = ("hidden", "read", "edit")
RECORD_ACTIONS = ("view", "edit", "delete")


def _sid(v) -> str | None:
    return str(v) if v is not None else None


def applies(rule, project_id=None, customer_id=None) -> bool:
    if rule.scope_type == "global":
        return True
    if rule.scope_type == "customer":
        return customer_id is not None and _sid(rule.scope_id) == _sid(customer_id)
    if rule.scope_type == "project":
        return project_id is not None and _sid(rule.scope_id) == _sid(project_id)
    return False


def _live(user, rules=None):
    """Rules that count: customer users never hold a global allow."""
    for r in (user.access_rules if rules is None else rules):
        if user.account_type == "customer" and r.effect == "allow" and r.scope_type == "global":
            continue
        yield r


def template_cells(user) -> set[str]:
    return {p.code for p in user.role.permissions if "." in p.code}  # old stored codes are ignored: the matrix is the source


def full_access(user) -> bool:
    """Admins and the product team hold everything. A stand-in user (a preview probe) counts only by its account type."""
    v = getattr(user, "is_admin", None)
    return bool(v) if v is not None else getattr(user, "account_type", None) == "admin"


def cells_with(user, project_id=None, customer_id=None, rules=None) -> set[str]:
    """Matrix cells the person holds in this context (no legacy codes). `rules` replaces the stored rules (used by the preview)."""
    if full_access(user):
        return set(CATALOGUE)
    cells = set(template_cells(user))
    deny: set[str] = set()
    for r in _live(user, rules):
        if r.kind not in CELL_KINDS + ("module",) or not applies(r, project_id, customer_id):
            continue
        if r.kind == "module":
            targets = {f"{r.key}.{a}" for a in MODULES.get(r.key, ("", ()))[1]} if r.effect == "deny" else {f"{r.key}.view"}
        else:
            targets = {r.key}
        targets &= set(CATALOGUE)
        if r.effect == "allow":
            cells |= targets
        else:
            deny |= targets
    return cells - deny


def effective_cells(user, project_id=None, customer_id=None, rules=None) -> set[str]:
    """Matrix cells plus the old-style codes derived from them (what `require()` checks)."""
    if full_access(user):
        return all_codes()
    cells = cells_with(user, project_id, customer_id, rules)
    return cells | derive_legacy(cells)


def can(user, cell: str, project_id=None, customer_id=None) -> bool:
    return cell in effective_cells(user, project_id, customer_id)


def has_scoped_rules(user) -> bool:
    return any(r.scope_type != "global" for r in user.access_rules)


def effective_map(user, rules=None) -> dict:
    """Global effective permission map: the cells held, and {module: [actions]}."""
    cells = cells_with(user, rules=rules)
    out = {m: [a for a in acts if f"{m}.{a}" in cells] for m, (_, acts) in MODULES.items()}
    return {"cells": sorted(cells), "modules": {m: v for m, v in out.items() if v}}


def customer_of(db, project_id):
    from app.models import Project
    return db.query(Project.customer_id).filter(Project.id == project_id).scalar() if project_id else None
