"""Idempotent bootstrap: permissions, roles, default status dictionary, optional super admin."""
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core.permissions import CATALOGUE, role_defaults, PERMISSIONS, ROLE_MATRIX
from app.core.security import MIN_PASSWORD_LENGTH, hash_password
from app.models import Permission, Role, StatusConfig, User

log = logging.getLogger(__name__)

# (code, label, category, color) -- generic defaults; editable in Status Configuration.
DEFAULT_STATUSES = [
    ("not_started", "Not Started", "not_started", "#64748b"),
    ("in_progress", "In Progress", "in_progress", "#d97706"),
    ("done", "Done", "done", "#16a34a"),
    ("blocked", "Blocked", "blocked", "#dc2626"),
    ("cancelled", "Cancelled", "cancelled", "#94a3b8"),
]
STATUS_ENTITIES = ["work_item", "milestone", "delivery_item", "dependency", "helpdesk_item", "integration_item", "report_item"]
# approval gates have their own, editable states (Status Configuration). The category decides what counts as approved.
GATE_STATUSES = [
    ("not_submitted", "Not submitted", "not_started", "#64748b"),
    ("submitted", "Submitted", "in_progress", "#d97706"),
    ("under_review", "Under review", "in_progress", "#d97706"),
    ("changes_requested", "Changes requested", "blocked", "#dc2626"),
    ("approved", "Approved", "done", "#16a34a"),
    ("rejected", "Rejected", "blocked", "#dc2626"),
]


def seed_countries(db: Session) -> None:
    """The ISO country list, added once (a database made by migrations already has it)."""
    from app.core.countries import COUNTRIES
    from app.models import Country

    have = set(db.scalars(select(Country.code)))
    for code, name in COUNTRIES:
        if code not in have:
            db.add(Country(code=code, name=name))
    db.flush()


DEFAULT_DEPARTMENTS = [("QA", "Quality Assurance"), ("IMPL", "Implementation")]


def ensure_default_departments(db: Session) -> None:
    """The two departments every project starts with. Added only when missing, so an Admin can rename or switch them off."""
    from app.models import Department

    have = {d.code.upper() for d in db.scalars(select(Department))}
    for code, name in DEFAULT_DEPARTMENTS:
        if code not in have:
            db.add(Department(code=code, name=name))
    db.commit()


def seed(db: Session, legacy_sets: bool = False) -> None:
    """legacy_sets: also create the retired permission sets (the test suite still uses them to model older accounts)."""
    seed_countries(db)
    from app.api.calendars import ensure_default_calendar
    ensure_default_calendar(db)
    from app.api.hierarchy import ensure_hierarchy_defaults
    ensure_hierarchy_defaults(db)
    ensure_default_departments(db)
    from app.api.milestone_templates import ensure_default_template
    ensure_default_template(db)
    perms = {p.code: p for p in db.scalars(select(Permission))}
    for code, desc in {**PERMISSIONS, **CATALOGUE}.items():
        if code not in perms:
            perms[code] = Permission(code=code, description=desc)
            db.add(perms[code])
    roles = {r.code: r for r in db.scalars(select(Role))}
    from app.core.permissions import CURRENT_SETS, SET_NAMES
    for code, (name, is_global, plist) in ROLE_MATRIX.items():
        if code not in CURRENT_SETS and not legacy_sets:
            continue
        name = SET_NAMES.get(code, name)
        role = roles.get(code)
        if role is None:
            role = roles[code] = Role(code=code, name=name, is_global_scope=is_global, is_system=True)
            db.add(role)
            role.permissions = [perms[c] for c in sorted(role_defaults(code))]
        elif not any("." in p.code for p in role.permissions):
            # a set from before the matrix: convert its old codes once. After this, edits made in the matrix are never overwritten.
            role.permissions = [perms[c] for c in sorted(role_defaults(code))]
        role.is_system = True
        role.name, role.is_global_scope = name, is_global  # built-in sets keep their name and scope; only their permissions are editable

    # phase 6, once: Project Managers may create and edit master data. Sets that already existed keep their edits, so the cells are added one time only.
    from app.core.permissions import ROLE_EXTRA
    from app.models import AppSetting
    if db.get(AppSetting, "phase6_pm_masters") is None:
        pm = roles.get("project_manager")
        if pm is not None:
            have = {p.code for p in pm.permissions}
            pm.permissions = list(pm.permissions) + [perms[c] for c in sorted(ROLE_EXTRA["project_manager"]) if c not in have]
        db.add(AppSetting(key="phase6_pm_masters", value="done"))

    # five permission sets, once: reset their permissions to the simple grid, move everyone by designation, retire the other sets, group the products
    if db.get(AppSetting, "sets_v5") is None and not legacy_sets:
        _five_sets(db, roles, perms)
        db.add(AppSetting(key="sets_v5", value="done"))

    # phase 7, once: flag older projects that break the new rules (listed in the Data Fix report). Nothing about them is changed.
    if db.get(AppSetting, "phase7_flagged") is None:
        from app.core.project_rules import scan
        db.flush()
        scan(db)
        db.add(AppSetting(key="phase7_flagged", value="done"))

    # phase 8, once: who may change columns (the plan's task-level columns; a task's detail grid). Sets that existed keep their edits otherwise.
    if db.get(AppSetting, "phase8_columns") is None:
        from app.core.permissions import COLUMN_CELLS

        for code, cells in COLUMN_CELLS.items():
            r = roles.get(code)
            if r is not None:
                have = {p.code for p in r.permissions}
                r.permissions = list(r.permissions) + [perms[c] for c in sorted(cells) if c not in have]
        db.add(AppSetting(key="phase8_columns", value="done"))

    if db.get(AppSetting, "phase10_sets") is None:  # once: sharing for viewing and detail lines join the sets that already existed
        from app.core.permissions import SET_CELLS

        for code, cells in SET_CELLS.items():
            r = roles.get(code)
            if r is not None:
                have = {p.code for p in r.permissions}
                r.permissions = list(r.permissions) + [perms[c] for c in sorted(cells) if c not in have]
        db.add(AppSetting(key="phase10_sets", value="done"))

    if db.get(AppSetting, "phase9_designations") is None:
        from app.models import HierarchyLevel

        add = {"Management": ["COO", "VP", "AVP"], "Project Manager": ["AM", "Product manager", "Product owner"],
               "Delivery Team": ["SR. Consultant", "Lead Business analyst", "Business analyst", "Associate Business analyst"]}
        levels = list(db.scalars(select(HierarchyLevel)))
        taken = {str(d).strip().lower() for lv in levels for d in (lv.designations or [])}
        for lv in levels:
            extra = [d for d in add.get(lv.name, []) if d.lower() not in taken]
            if extra:
                lv.designations = list(lv.designations or []) + extra
                taken |= {d.lower() for d in extra}
        db.add(AppSetting(key="phase9_designations", value="done"))

    existing = {(s.entity_type, s.code) for s in db.scalars(select(StatusConfig))}
    for entity in STATUS_ENTITIES:
        for i, (code, label, cat, color) in enumerate(DEFAULT_STATUSES):
            if (entity, code) not in existing:
                db.add(StatusConfig(entity_type=entity, code=code, label=label, category=cat, color=color, sort_order=i))
    for i, (code, label, cat, color) in enumerate(GATE_STATUSES):
        if ("approval_gate", code) not in existing:
            db.add(StatusConfig(entity_type="approval_gate", code=code, label=label, category=cat, color=color, sort_order=i))
    db.flush()

    s = get_settings()
    if s.admin_password:
        if len(s.admin_password) < MIN_PASSWORD_LENGTH:
            raise RuntimeError(f"ADMIN_PASSWORD must be at least {MIN_PASSWORD_LENGTH} characters")
        email = s.admin_email.lower()
        if db.scalar(select(User).where(User.email == email)) is None:
            db.add(User(email=email, full_name="Administrator", password_hash=hash_password(s.admin_password),
                        role_id=roles["super_admin"].id, account_type="admin"))
            log.info("Created bootstrap admin %s", email)
    else:
        log.warning("ADMIN_PASSWORD not set: no bootstrap admin created")
    db.commit()


def _five_sets(db: Session, roles: dict, perms: dict) -> None:
    from app.core.permissions import CURRENT_SETS, role_defaults, set_for_designation
    from app.models import User
    from app.models.master import Product

    db.flush()
    for code in CURRENT_SETS:
        if code in roles:
            roles[code].permissions = [p for p in roles[code].permissions if "." not in p.code] + [perms[c] for c in sorted(role_defaults(code))]
    fallback = {"admin": "super_admin", "customer": "customer_user", "partner": "consultant", "internal": "consultant"}
    for u in db.scalars(select(User)):
        code = set_for_designation(u.designation) if u.account_type != "customer" else "customer_user"
        current = next((c for c, r in roles.items() if r.id == u.role_id), None)
        if code is None:
            code = current if current in CURRENT_SETS else fallback.get(u.account_type, "consultant")
        if code in roles:
            u.role_id = roles[code].id
    db.flush()
    used = {rid for (rid,) in db.execute(select(User.role_id).distinct())}
    for code, r in list(roles.items()):
        if code not in CURRENT_SETS and r.id not in used and (r.is_system or code.startswith("custom_")):
            db.delete(r)
    # product groups: ERP (ERP, Finance and Base), PLM, PPC (production planning)
    prods = {p.code: p for p in db.scalars(select(Product))}
    if prods and "BASE" not in prods:
        prods["BASE"] = Product(code="BASE", name="Base", category="ERP", description="ERP Base"); db.add(prods["BASE"])
    for code, group in {"ERP": "ERP", "FINANCE": "ERP", "BASE": "ERP", "PLM": "PLM", "PLAN": "PPC"}.items():
        if code in prods and not prods[code].category:
            prods[code].category = group
