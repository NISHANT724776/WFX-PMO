"""Field catalogue and field/record enforcement.

Enforced today on Activities (work items) and Issues (pending items). Other entities are listed so the screen and the preview show them,
but they are marked `enforced: False` ("not enforced yet") until their endpoints call these helpers.
"""
from __future__ import annotations

from fastapi import HTTPException, status

from app.core.access import FIELD_MODES, _live, applies

ENTITIES = {
    "work_item": {"label": "Activities", "module": "plan", "enforced": True},
    "pending_item": {"label": "Issues (pending items)", "module": "pending", "enforced": True},
    "project": {"label": "Projects", "module": "projects", "enforced": True},
    "customer": {"label": "Customers", "module": "masters", "enforced": True},
    "brd": {"label": "BRD requirements", "module": "delivery", "enforced": False},
}
# (key, label, internal_only)  internal_only = hidden from customer users unless a rule says otherwise
_FIELDS = {
    "work_item": [
        ("title", "Title", False), ("responsible_party", "Owner party", False), ("owner_name", "Owner", False), ("responsible_user_id", "Responsible user", False), ("notification_user_id", "Notification user", False), ("location_label", "Location", False),
        ("delivery_mode", "Delivery mode", False), ("planned_start", "Planned start", False), ("planned_finish", "Planned finish", False),
        ("revised_start", "Revised start", False), ("revised_finish", "Revised finish", False), ("actual_start", "Actual start", False),
        ("actual_finish", "Actual finish", False), ("status_raw", "Status text", False), ("percent_complete", "Percent complete", False),
        ("duration_days", "Duration (days)", False), ("dependencies_text", "Dependencies (text)", True), ("resource_allocation", "Resource allocation", True),
        ("remarks", "Remarks", True), ("grace_days", "Grace days", True), ("delay_reason", "Delay reason", True),
    ],
    "pending_item": [
        ("category", "Category", False), ("pending_with", "Pending with", False), ("description", "Description", False), ("owner_name", "Owner", False),
        ("original_target_date", "Original target", False), ("revised_target_date", "Revised target", False), ("actual_closure_date", "Closure date", False),
        ("status_raw", "Status text", False), ("remarks", "Remarks", True),
    ],
    "project": [("name", "Name", False), ("owner", "Owner", True), ("start_date", "Start date", False), ("go_live_date", "Go-live date", False), ("grace_days", "Grace days", True), ("calendar", "Calendar", True), ("status", "Status", False), ("needs_review", "Data review flag", True)],
    "customer": [("name", "Name", False), ("country", "Country", False), ("contact_name", "Contact name", False), ("contact_email", "Contact e-mail", False), ("phone", "Phone", False), ("status", "Status", True)],
    "brd": [("description", "Description", False), ("priority", "Priority", False), ("functional_owner", "Functional owner", True), ("product_owner", "Product owner", True)],
}
_RANK = {"global": 0, "customer": 1, "project": 2}
_STRICT = {"edit": 0, "read": 1, "hidden": 2}


def catalogue() -> list[dict]:
    return [{"entity": e, **meta, "fields": [{"key": k, "label": lb, "internal_only": io, "customer_visible": not io} for k, lb, io in _FIELDS[e]]}
            for e, meta in ENTITIES.items()]


def field_modes(user, entity: str, project_id=None, customer_id=None, rules=None) -> dict[str, str]:
    """{field: hidden|read|edit} for this person on this entity in this context."""
    if user.account_type == "admin":
        return {k: "edit" for k, _, _ in _FIELDS[entity]}
    modes = {k: ("hidden" if (io and user.account_type == "customer") else "edit") for k, _, io in _FIELDS[entity]}
    best: dict[str, tuple[int, int]] = {}  # field -> (specificity, strictness) of the rule that set it
    for r in _live(user, rules):
        if r.kind != "field" or not applies(r, project_id, customer_id) or "." not in r.key:
            continue
        ent, fld = r.key.split(".", 1)
        if ent != entity or fld not in modes:
            continue
        mode = r.value if r.value in FIELD_MODES else "read"
        if r.effect == "deny":  # a deny on a field means no access: hidden
            mode = "hidden"
        score = (_RANK.get(r.scope_type, 0), _STRICT[mode])  # the most specific scope wins; at the same scope the stricter mode wins
        if fld not in best or score > best[fld]:
            best[fld], modes[fld] = score, mode
    return modes


def mask(out: dict, modes: dict[str, str]) -> dict:
    """Drops hidden fields from a response (the dict is changed and returned)."""
    for k, m in modes.items():
        if m == "hidden":
            out.pop(k, None)
    return out


def check_writable(data: dict, modes: dict[str, str]) -> None:
    for k in data:
        if modes.get(k) in ("hidden", "read"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You cannot change the field {k}")


def _record_denies(user, entity: str, project_id, customer_id):
    pre = entity + ":"
    return [r for r in _live(user) if r.kind == "record" and r.effect == "deny" and r.key.startswith(pre) and applies(r, project_id, customer_id)]


def denied_records(user, entity: str, project_id=None, customer_id=None) -> set[str]:
    """Record ids the person may not even see (list endpoints leave them out)."""
    if user.account_type == "admin":
        return set()
    return {r.key[len(entity) + 1:] for r in _record_denies(user, entity, project_id, customer_id) if r.value == "view"}


def require_record(user, entity: str, record_id, action: str, project_id=None, customer_id=None) -> None:
    if user.account_type == "admin":
        return
    for r in _record_denies(user, entity, project_id, customer_id):
        if r.key == f"{entity}:{record_id}" and (r.value == action or (action == "edit" and r.value == "view")):
            if r.value == "view":
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You are not allowed to {action} this record")
