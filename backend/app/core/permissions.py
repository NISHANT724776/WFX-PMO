"""Permission catalogue and default role matrix. Seeded into the DB; DB is the runtime source of truth."""

PERMISSIONS: dict[str, str] = {
    "users:read": "View users",
    "users:write": "Create/edit users, reset passwords, grant project access",
    "master:read": "View master data",
    "master:write": "Create/edit master data (customers, products, locations, ...)",
    "projects:read": "View projects (scoped by project access)",
    "projects:create": "Create / delete projects",
    "projects:write": "Edit projects, products, sites (scoped by project access)",
    "custom_fields:write": "Configure flex fields",
    "audit:read": "Read audit log",
    "dashboards:export": "Export dashboards to PowerPoint",
    "dashboards:manage": "Create, edit and delete organisation-wide (management) dashboard layouts",
    "comments:read": "Read internal comments and attachments (customers cannot)",
    "comments:write": "Add comments and attachments on records they can see",
    "plan:approve": "Approve or reject date revisions",
    "imports:read": "View own / accessible Excel imports and templates",
    "imports:upload": "Upload workbooks, edit mappings, validate and preview (no commit)",
    "imports:commit": "Approve and commit an import into a project (project-scoped)",
    "imports:rollback": "Roll back a committed import",
}

# role code -> (display name, is_global_scope, permissions)
_READ = ["master:read", "projects:read"]
ROLE_MATRIX: dict[str, tuple[str, bool, list[str]]] = {
    "super_admin": ("Full access", True, list(PERMISSIONS)),  # code kept for existing data; Admin accounts get full access anyway
    "pmo": (
        "PMO",
        True,
        ["master:read", "master:write", "projects:read", "projects:create", "projects:write",
         "custom_fields:write", "audit:read", "users:read",
         "imports:read", "imports:upload", "imports:commit", "imports:rollback", "plan:approve", "dashboards:export", "dashboards:manage", "comments:read", "comments:write"],
    ),
    "project_manager": ("Project Manager", False, [*_READ, "projects:write", "imports:read", "imports:upload", "imports:commit", "plan:approve", "dashboards:export", "comments:read", "comments:write"]),
    # APM: the Project Manager set without the right to create or edit master data (assigned to people whose designation is APM)
    "assistant_pm": ("Assistant Project Manager", False, [*_READ, "projects:write", "imports:read", "imports:upload", "imports:commit", "plan:approve", "dashboards:export", "comments:read", "comments:write"]),
    "functional_consultant": ("Functional Consultant", False, [*_READ, "imports:read", "imports:upload", "comments:read", "comments:write"]),
    "developer": ("Developer", False, [*_READ, "comments:read", "comments:write"]),
    # Team member: sees the project, comments, attaches files, and reports progress on the work given to them (that last part needs no edit right)
    "team_member": ("Team member", False, [*_READ, "comments:read", "comments:write"]),
    "qa": ("QA", False, [*_READ, "comments:read", "comments:write"]),
    "management": ("Management / Executive", True, [*_READ, "dashboards:export", "comments:read"]),
    "customer_user": ("Customer (view)", False, ["projects:read"]),
    # AM: everything on the projects assigned to them, read-only on every other project (see deps.project_access_level)
    "account_manager": ("Account Manager", True, [*_READ, "projects:write", "imports:read", "imports:upload", "imports:commit", "plan:approve", "dashboards:export", "comments:read", "comments:write"]),
    # SR. Consultant, Consultant and the Business analysts: their assigned projects, read-only, except the detailed view of a task and their own tasks
    "consultant": ("Consultant / Business analyst", False, [*_READ, "comments:read", "comments:write"]),
}


# cells a built-in set holds on top of what its old definition gave (master-data management for Project Managers, phase 6)
ROLE_EXTRA: dict[str, set[str]] = {"project_manager": {"masters.create", "masters.edit"}}
# phase 8: the plan's task-level columns are set by PMO, Project Managers and APMs; the columns of a task's detail grid by everyone who works on it
COLUMN_CELLS: dict[str, set[str]] = {
    **{r: {"plan_columns.configure", "detail_columns.configure"} for r in ("super_admin", "pmo", "project_manager", "assistant_pm")},
    **{r: {"detail_columns.configure"} for r in ("functional_consultant", "developer", "team_member", "qa")},
}
ROLE_EXTRA_LEGACY: dict[str, set[str]] = {"project_manager": {"master:write"}}  # the old code those cells are worth

ACCOUNT_TYPES = ("admin", "internal", "customer", "partner")
DESIGNATIONS = ("COO", "VP", "AVP", "AM", "PM", "Product manager", "Product owner", "SR. Consultant", "Consultant", "Lead Business analyst", "Business analyst", "Associate Business analyst", "Customer contact")
# how each old role became an account type + designation (migration 0013)
ROLE_TO_ACCOUNT = {"super_admin": ("admin", None), "pmo": ("admin", "PMO Lead"), "project_manager": ("internal", "PM"), "assistant_pm": ("internal", "APM"),
                   "functional_consultant": ("internal", "Consultant"), "developer": ("internal", "Developer"), "team_member": ("internal", "Team member"), "qa": ("internal", "QA"),
                   "management": ("internal", "Management"), "customer_user": ("customer", "Customer contact")}


# ============================================================================================ permission matrix (v3, phase 2)
# One permission = "<module>.<action>". The matrix below is the single source of truth: a permission set stores these codes only.
# The older codes ("projects:write", "plan:approve", ...) that existing endpoints check are DERIVED from the matrix (ALIASES),
# so changing a cell in the matrix changes what every old and new endpoint allows.
ACTIONS: dict[str, str] = {
    "view": "View", "create": "Create", "edit": "Edit", "delete": "Delete / archive", "assign": "Assign",
    "approve": "Approve", "import": "Import", "export": "Export", "manage": "Manage", "configure": "Configure", "share": "Share for viewing",
}
MODULES: dict[str, tuple[str, tuple[str, ...]]] = {
    "masters": ("Master data", ("view", "create", "edit", "delete", "import", "export")),
    "projects": ("Projects", ("view", "create", "edit", "delete", "assign", "share")),
    "plan": ("Plan and dates", ("view", "create", "edit", "delete", "assign", "approve", "import", "export")),
    "delivery": ("Delivery and development", ("view", "create", "edit", "delete", "assign", "export")),
    "pending": ("Pending items", ("view", "create", "edit", "delete", "assign", "export")),
    "uat": ("UAT scenarios and defects", ("view", "create", "edit", "delete", "assign", "approve", "export")),
    "reports": ("Reports, prints and integrations", ("view", "create", "edit", "delete", "approve", "export")),
    "trackers": ("Trackers and sign-off dates", ("view", "create", "edit", "delete", "approve", "export")),
    "dashboards": ("Dashboards", ("view", "export", "manage")),
    "raci": ("RACI", ("view", "edit", "assign")),
    "comments": ("Comments and files", ("view", "create", "delete")),
    "imports": ("Excel import", ("view", "import", "approve", "manage")),
    "users": ("Users and access", ("view", "create", "edit", "assign", "manage")),
    "audit": ("Audit log", ("view", "export")),
    "settings": ("Settings and flex fields", ("view", "configure")),
    "plan_columns": ("Plan columns (task level): add, rename, hide, delete", ("configure",)),
    "detail_columns": ("Task detail columns: add, rename, hide, delete", ("configure",)),
    "plan_details": ("Task detail lines: add, edit, close, delete", ("edit",)),
}
CATALOGUE: dict[str, str] = {f"{m}.{a}": f"{label}: {ACTIONS[a]}" for m, (label, acts) in MODULES.items() for a in acts}
_WORKSPACE = ("plan", "delivery", "pending", "uat", "reports", "trackers")

# old code -> the matrix cells that, together, grant it. A user holds an old code when they hold ALL of its cells.
ALIASES: dict[str, tuple[str, ...]] = {
    "users:read": ("users.view",), "users:write": ("users.edit",),
    "master:read": ("masters.view",), "master:write": ("masters.edit",),
    "projects:read": ("projects.view",), "projects:create": ("projects.create",), "projects:write": ("projects.edit",),
    "custom_fields:write": ("settings.configure",), "audit:read": ("audit.view",),
    "dashboards:export": ("dashboards.export",), "dashboards:manage": ("dashboards.manage",),
    "comments:read": ("comments.view",), "comments:write": ("comments.create",),
    "plan:approve": ("plan.approve",),
    "imports:read": ("imports.view",), "imports:upload": ("imports.import",), "imports:commit": ("imports.approve",), "imports:rollback": ("imports.manage",),
}
# old code -> matrix cells it stands for (used once, to convert the permission sets that existed before the matrix)
FORWARD: dict[str, tuple[str, ...]] = {
    "users:read": ("users.view",), "users:write": ("users.create", "users.edit", "users.assign"),
    "master:read": ("masters.view", "masters.export"), "master:write": ("masters.create", "masters.edit", "masters.delete", "masters.import"),
    "projects:read": ("projects.view", *(f"{m}.view" for m in _WORKSPACE), "dashboards.view", "raci.view"),
    "projects:create": ("projects.create", "projects.delete"),
    "projects:write": ("projects.edit", "projects.assign", "raci.edit", "raci.assign", "plan.import",
                       *(f"{m}.{a}" for m in _WORKSPACE for a in ("create", "edit", "delete", "assign") if a in dict(MODULES)[m][1])),
    "custom_fields:write": ("settings.view", "settings.configure"), "audit:read": ("audit.view", "audit.export"),
    "dashboards:export": ("dashboards.export", *(f"{m}.export" for m in _WORKSPACE if "export" in dict(MODULES)[m][1])),
    "dashboards:manage": ("dashboards.manage",),
    "comments:read": ("comments.view",), "comments:write": ("comments.create", "comments.delete"),
    "plan:approve": ("plan.approve", "uat.approve", "reports.approve", "trackers.approve"),
    "imports:read": ("imports.view",), "imports:upload": ("imports.import",), "imports:commit": ("imports.approve",), "imports:rollback": ("imports.manage",),
}


def expand_legacy(old_codes) -> set[str]:
    """Matrix cells equivalent to a list of old-style codes."""
    out: set[str] = set()
    for c in old_codes:
        out |= set(FORWARD.get(c, ()))
    return out


def derive_legacy(cells: set[str]) -> set[str]:
    """Old-style codes a set of matrix cells is worth, so existing endpoint checks keep working."""
    return {old for old, need in ALIASES.items() if set(need) <= cells}


def all_codes() -> set[str]:
    return set(CATALOGUE) | set(ALIASES)


# phase 10: sharing a project for viewing, and the detail lines of a task (which no longer need the right to edit the whole plan)
SET_CELLS: dict[str, set[str]] = {
    "super_admin": {"projects.share", "plan_details.edit"}, "pmo": {"projects.share", "plan_details.edit"},
    "account_manager": {"projects.share", "plan_details.edit", "plan_columns.configure", "detail_columns.configure"},
    "project_manager": {"projects.share", "plan_details.edit"}, "assistant_pm": {"plan_details.edit"},
    "consultant": {"plan_details.edit", "detail_columns.configure"},
}

# designation -> the permission set it gets (an Admin can still pick another set for one person)
DESIGNATION_SET: dict[str, str] = {
    **{d: "super_admin" for d in ("coo", "vp", "avp", "product manager", "product owner")},  # full access
    "am": "account_manager", "pm": "project_manager",
    **{d: "consultant" for d in ("sr. consultant", "consultant", "lead business analyst", "business analyst", "associate business analyst")},
    "customer contact": "customer_user",
}


def set_for_designation(designation: str | None) -> str | None:
    return DESIGNATION_SET.get((designation or "").strip().lower())


def role_defaults(code: str) -> set[str]:
    """Matrix cells for a built-in permission set, taken from its old definition."""
    return expand_legacy(ROLE_MATRIX[code][2]) | ROLE_EXTRA.get(code, set()) | COLUMN_CELLS.get(code, set()) | SET_CELLS.get(code, set())
