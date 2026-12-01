"""One workbook that sets everything up, end to end: masters, people, team, calendar, the project, milestones, tasks (with owners, dates and
dependencies) and the calculations that follow. Preview checks every sheet and writes nothing; Create runs it all in ONE transaction (the masters
are the only part that may already be saved: they are harmless and reusable), so a failure leaves no half-built project.

Sheets (all optional except where a later sheet needs an earlier one):
  Customers, Products, Locations, Departments, ...   the Master Import sheets (same columns as the Master Import template)
  Users        Name, E-mail, Account type, Role, Designation, WhatsApp, Customer (for customer accounts)
  Team         Team, Level (top first), Person, Reports to
  Calendar     Calendar, Weekly offs, Holiday date, Holiday name, Location
  Project      one row: Code, Name, Customer, Owner, Team, Calendar, Products, Sites, Departments, Start, Go-live, Grace days, Date rule, Status
  Milestones   Milestone (in the order they should appear)
  Tasks        Milestone, Task, Parent task, Responsible, Notification users, Owner type, Product, Start, Finish, Duration (days), Status, Remarks
  Dependencies Task, Depends on, Lag days
  Details      Task, Item, Responsibility, Planned date, Actual date, Status, Remarks   (the detail grid under a task)
  Register     Kind, Title, Owner, Impact, Likelihood, Due, Mitigation, Task               (risks, issues, decisions, assumptions)
  Grid ...     Any sheet whose name starts with "Grid" is a free-form detail grid under a task: the first column is Task, every other column becomes a column of the grid
               (dates, numbers, people, pick-lists and long text are recognised from the values)
  Rules        Name, When, Status becomes, Moved later by (days), Milestone, Action, Tell, Message, On   (automation rules)
  Approvals    Task, Approver, Note                                                                       (asks people to approve tasks)
  A project whose Code already exists is UPDATED: new milestones, tasks, lines, risks and rules are added, matching tasks are changed, dates go through approved revisions.
  Detailed Project Plan-A   the Teggra plan layout, read as it is (Phase headings become milestones) and combined with the fresh Tasks sheet
"""
import io
import re
import secrets
import uuid
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.models import (
    Calendar, CalendarHoliday, CalendarWeeklyOff, Customer, Department, HierarchyTeam, HierarchyTeamLevel, HierarchyTeamMember, Location, Notification, Product, Project,
    ProjectPhase, ProjectWorkspace, RegisterItem, Role, TaskDetailRow, TaskDetailSheet, User, WorkItemDependency,
)
from app.models.canonical import WorkItem
from app.modules.excel_intel import teggra_template
from app.modules.master_import import service as masters

SHEETS = {
    "Users": ["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"],
    "Team": ["Team", "Level", "Person", "Reports to"],
    "Calendar": ["Calendar", "Weekly offs", "Holiday date", "Holiday name", "Location"],
    "Project": ["Code", "Name", "Customer", "Owner", "Team", "Calendar", "Products", "Sites", "Departments", "Start", "Go-live", "Grace days", "Date rule", "Status", "Description", "Stage", "Primary site"],
    "Milestones": ["Milestone"],
    "Tasks": ["Milestone", "Task", "Parent task", "Responsible", "Notification users", "Owner type", "Product", "Start", "Finish", "Duration (days)", "Status", "Remarks",
              "Location", "Mode", "Actual start", "Actual finish", "Percent done", "Depends on"],
    "Dependencies": ["Task", "Depends on", "Lag days"],
    "Details": ["Task", "Item", "Responsibility", "Planned date", "Actual date", "Status", "Remarks"],
    "Register": ["Kind", "Title", "Owner", "Impact", "Likelihood", "Due", "Mitigation", "Task"],
    "Rules": ["Name", "When", "Status becomes", "Moved later by (days)", "Milestone", "Action", "Tell", "Message", "On"],
    "Approvals": ["Task", "Approver", "Note"],
}
TRIGGER_WORDS = {"status changed": "status_changed", "finish moved later": "finish_moved_later", "task created": "task_created"}
CATEGORIES = ("not_started", "in_progress", "done", "blocked", "cancelled")
OWN_SHEETS = [*SHEETS, teggra_template.SHEET]  # sheets the Master Import must leave alone
DETAIL_COLUMNS = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "planned", "label": "Planned date", "type": "date"},
                  {"key": "actual", "label": "Actual date", "type": "date"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "In progress", "Done", "Blocked"]},
                  {"key": "remarks", "label": "Remarks", "type": "longtext"}]
DETAIL_STATUS = {"open": "Open", "in progress": "In progress", "in-progress": "In progress", "done": "Done", "blocked": "Blocked"}
REGISTER_STATUS = {"risk": "open", "issue": "open", "decision": "proposed", "assumption": "open"}
LEVELS = ("low", "medium", "high")
TEGGRA_STATUS = {"done": "done", "not started": "not_started", "in-progress": "in_progress", "in progress": "in_progress"}
ACCOUNT_TYPES = ("admin", "internal", "customer", "partner")
DEFAULT_ROLE = {"admin": "super_admin", "internal": "team_member", "customer": "customer_user", "partner": "team_member"}
OWNER_TYPES = ("WFX", "Customer", "Partner")
STATUSES = ("not_started", "in_progress", "done", "blocked")
PROJECT_STATUS = ("DRAFT", "ACTIVE", "ON_HOLD", "CLOSED")
WEEKDAYS = {"mon": 0, "tue": 1, "wed": 2, "thu": 3, "fri": 4, "sat": 5, "sun": 6}
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class SetupError(Exception):
    pass


def _n(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip().lower()


def _s(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip()


def _date(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    t = _s(v)
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d %b %Y", "%d-%b-%Y"):
        try:
            return datetime.strptime(t[:11] if fmt == "%d %b %Y" else t, fmt).date()
        except ValueError:
            continue
    return None


def _list(v: Any) -> list[str]:
    return [x.strip() for x in re.split(r"[,;\n]", str(v or "")) if x.strip()]


# ------------------------------------------------------------------------------------------------ reading the file
def table(grids: list, name: str) -> tuple[list[dict], bool]:
    """Rows of a sheet as dicts keyed by the normalised header (plus '_row', the Excel row number). (rows, sheet_found)."""
    g = next((g for g in grids if _n(g.name) == _n(name)), None)
    if g is None or not g.rows:
        return [], g is not None
    head = [_n(h) for h in g.rows[0]]
    out = []
    for i, r in enumerate(g.rows[1:], start=2):
        if not any(_s(c) for c in r):
            continue
        d = {head[j]: r[j] for j in range(min(len(head), len(r))) if head[j]}
        d["_row"] = i
        out.append(d)
    return out, True


def _get(d: dict, col: str) -> Any:
    return d.get(_n(col))


def _slug(name: str, used: set[str]) -> str:
    base = re.sub(r"[^A-Za-z0-9]+", "-", name).strip("-").upper()[:30] or "NEW"
    code, i = base, 2
    while code.lower() in used:
        code, i = f"{base[:27]}-{i}", i + 1
    used.add(code.lower())
    return code


def _as_setup(filename: str, data: bytes, cfg: dict | None) -> tuple[bytes, dict]:
    """A tracker workbook (a master sheet of events over Planned/Actual date pairs, plus other tabs) is turned into a setup workbook on the spot, so the
    tracker itself can be uploaded. A file that already has setup sheets is left alone."""
    cfg = dict(cfg or {})
    if not filename.lower().endswith(".xlsx"):
        return data, cfg
    import openpyxl

    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True)
        names = {_n(x) for x in wb.sheetnames}
        wb.close()
    except Exception:  # noqa: BLE001 - an unreadable file is reported by the normal reader
        return data, cfg
    ours = {_n(x) for x in SHEETS} | {_n(teggra_template.SHEET)}
    if names & ours or any(x.startswith("grid") for x in names):
        return data, cfg
    from app.modules.setup_workbook import tracker

    try:
        out, _rep = tracker.convert_bytes(data)
    except tracker.TrackerError:
        return data, cfg
    cfg["tracker"] = True  # people named in a tracker are placeholders: only those that already exist are used, the rest are left unassigned
    return out, cfg


_NOISE = {"pvt", "ltd", "limited", "private", "inc", "llp", "co", "the", "and"}


def _key(text: Any) -> str:
    """A name reduced to what matters for matching: 'KS Fashion Pvt. Ltd' and 'ks fashion' are the same."""
    words = [w for w in re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).split() if w not in _NOISE]
    return "".join(words)


_MASTER_SHEETS = (("customers", "Customers", Customer), ("products", "Products", Product), ("locations", "Locations", Location), ("departments", "Departments", Department))


def _suggest_for(name: str, code: str, pool: list[tuple[str, str]]) -> dict | None:
    """The existing record a new name looks most like (same words, one name inside the other, or a close spelling); None when nothing is close."""
    from difflib import SequenceMatcher

    best, score = None, 0.0
    for pc, pn in pool:
        sc = 0.0
        for x in (_key(name), _key(code)):
            for y in (_key(pn), _key(pc)):
                if not x or not y:
                    continue
                r = 1.0 if x == y else max(SequenceMatcher(None, x, y).ratio(), 0.85 if ((x in y or y in x) and min(len(x), len(y)) >= 3) else 0.0)
                sc = max(sc, r)
        if sc > score:
            best, score = (pc, pn), sc
    return {"code": best[0], "name": best[1], "score": round(score, 2)} if best and score >= 0.72 else None


def build_review(db: Session, data: bytes) -> dict:
    """What the upload would do with every customer, product, location, department and person, so it can be checked before anything is created.
    Each item says what it is in the file, what it matches on its own (an exact match or a likely one) and how many tasks use it."""
    import openpyxl

    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=False)

    def sheet(name: str):
        return next((w for w in wb.worksheets if _n(w.title) == _n(name)), None)

    def rows_of(ws):
        head = [_n(c.value) for c in ws[1]]
        return head, [[c.value for c in r] for r in ws.iter_rows(min_row=2)]

    tasks_ws = sheet("Tasks")
    th, trows = rows_of(tasks_ws) if tasks_ws is not None else ([], [])

    def used(col: str, token_keys: set[str]) -> int:
        if _n(col) not in th:
            return 0
        i = th.index(_n(col))
        return sum(1 for r in trows if i < len(r) and any(_key(x) in token_keys for x in re.split(r"[,;\n]", str(r[i] or ""))))

    out: dict[str, list[dict]] = {}
    for kind, sheet_name, model in _MASTER_SHEETS:
        ws = sheet(sheet_name)
        if ws is None:
            out[kind] = []
            continue
        head, rows = rows_of(ws)
        if "code" not in head or "name" not in head:
            out[kind] = []
            continue
        ci, ni = head.index("code"), head.index("name")
        pool = [(str(c), str(n)) for c, n in db.execute(select(model.code, model.name)).all()]
        exact: dict[str, tuple[str, str]] = {}
        for pc, pn in pool:
            exact.setdefault(_key(pc), (pc, pn))
            exact.setdefault(_key(pn), (pc, pn))
        items = []
        for r in rows:
            code, name = _s(r[ci]) if ci < len(r) else "", _s(r[ni]) if ni < len(r) else ""
            if not code and not name:
                continue
            hit = exact.get(_key(code)) or exact.get(_key(name))
            sug = None if hit else _suggest_for(name, code, pool)
            keys = {_key(code), _key(name)}
            uses = used("Product", keys) if kind == "products" else used("Location", keys) if kind == "locations" else None
            items.append({"key": f"{kind}|{code}", "code": code, "name": name, "uses": uses,
                          "match": {"code": hit[0], "name": hit[1]} if hit else None, "suggest": sug})
        out[kind] = items
    people = []
    uws = sheet("Users")
    if uws is not None:
        head, rows = rows_of(uws)
        if "name" in head and ("e-mail" in head or "e mail" in head):
            ni = head.index("name")
            ei = head.index("e-mail") if "e-mail" in head else head.index("e mail")
            ti = head.index("account type") if "account type" in head else None
            di = head.index("designation") if "designation" in head else None
            by_name: dict[str, list[tuple[str, str]]] = {}
            for fn, em in db.execute(select(User.full_name, User.email).where(User.status == "ACTIVE")).all():
                by_name.setdefault(_key(fn), []).append((em, fn))
            pool = [(em, fn) for fn, em in db.execute(select(User.full_name, User.email).where(User.status == "ACTIVE")).all()]
            for r in rows:
                name, email = _s(r[ni]) if ni < len(r) else "", _s(r[ei]) if ei < len(r) else ""
                if not name:
                    continue
                hit = by_name.get(_key(name), [])
                hit = hit[0] if len(hit) == 1 else None
                sug = None if hit else _suggest_for(name, "", [(em, fn) for em, fn in pool])
                n_tasks = sum(1 for tr in trows if any(email and email in str(c or "") for c in tr))
                people.append({"key": f"people|{email}", "code": email, "name": name, "uses": n_tasks, "account_type": _s(r[ti]) if ti is not None and ti < len(r) else "internal",
                               "designation": (_s(r[di]) if di is not None and di < len(r) else "") or None,
                               "match": {"code": hit[0], "name": hit[1]} if hit else None, "suggest": {"code": sug["code"], "name": sug["name"], "score": sug["score"]} if sug else None})
    out["people"] = people
    return out


def _match_existing(db: Session, data: bytes, decisions: dict | None = None) -> tuple[bytes, dict]:
    """Smart mapping for a converted tracker. Each customer, product, location, department and person is handled by the decision the user made in the review
    (use an existing record, create it new, or leave it out); with no decision, an exact match (code, or a name that matches once case, punctuation and 'Pvt Ltd'
    are ignored) is used and the rest is created. References in the sheets are rewritten to follow. Returns the workbook and how many of each were matched."""
    import openpyxl

    decisions = decisions or {}
    wb = openpyxl.load_workbook(io.BytesIO(data))
    found = {"customers": 0, "products": 0, "locations": 0, "departments": 0, "people": 0, "skipped": 0, "renamed": 0}
    index: dict[str, dict[str, str]] = {}
    tokmap: dict[str, dict[str, str | None]] = {k: {} for k, _, _ in _MASTER_SHEETS}
    for kind, _sn, model in _MASTER_SHEETS:
        idx: dict[str, str] = {}
        for code, name in db.execute(select(model.code, model.name)).all():
            idx.setdefault(_key(code), code)
            idx.setdefault(_key(name), code)
        index[kind] = idx
    for kind, sheet, _model in _MASTER_SHEETS:
        ws = next((w for w in wb.worksheets if _n(w.title) == _n(sheet)), None)
        if ws is None:
            continue
        head = [_n(c.value) for c in ws[1]]
        if "code" not in head or "name" not in head:
            continue
        ci, ni = head.index("code"), head.index("name")
        for r in range(ws.max_row, 1, -1):
            code, name = _s(ws.cell(r, ci + 1).value), _s(ws.cell(r, ni + 1).value)
            d = decisions.get(f"{kind}|{code}")
            if d:
                act = d.get("action")
                if act == "map" and d.get("target"):
                    tokmap[kind][_key(code)] = tokmap[kind][_key(name)] = d["target"]
                    ws.delete_rows(r)
                    found[kind] += 1
                    continue
                if act == "skip":
                    tokmap[kind][_key(code)] = tokmap[kind][_key(name)] = None
                    ws.delete_rows(r)
                    found["skipped"] += 1
                    continue
                new_name = _s(d.get("name"))
                if act == "new" and new_name and new_name != name:
                    ws.cell(r, ni + 1).value = new_name
                    tokmap[kind][_key(name)] = new_name
                    found["renamed"] += 1
                continue  # create it as it is (or renamed)
            if index[kind].get(_key(code)) or index[kind].get(_key(name)):
                ws.delete_rows(r)
                found[kind] += 1

    def remap(ws_name: str, col: str, kind: str) -> None:
        ws = next((w for w in wb.worksheets if _n(w.title) == _n(ws_name)), None)
        if ws is None:
            return
        head = [_n(c.value) for c in ws[1]]
        if _n(col) not in head:
            return
        ci = head.index(_n(col)) + 1
        for r in range(2, ws.max_row + 1):
            v = ws.cell(r, ci).value
            if not v:
                continue
            parts = [x.strip() for x in re.split(r"[,;\n]", str(v)) if x.strip()]
            new = []
            for x in parts:
                k = _key(x)
                if k in tokmap[kind]:
                    if tokmap[kind][k]:
                        new.append(tokmap[kind][k])
                else:
                    new.append(index[kind].get(k) or x)
            if new != parts:
                ws.cell(r, ci).value = ", ".join(new)

    for col, kind in (("Customer", "customers"), ("Products", "products"), ("Sites", "locations"), ("Primary site", "locations"), ("Departments", "departments")):
        remap("Project", col, kind)
    remap("Tasks", "Product", "products")
    remap("Tasks", "Location", "locations")

    # people: map onto a user, give a new person their real e-mail, or leave them out; with no decision a user with the same full name is used
    users_ws = next((w for w in wb.worksheets if _n(w.title) == "users"), None)
    if users_ws is not None:
        head = [_n(c.value) for c in users_ws[1]]
        if "name" in head and ("e mail" in head or "e-mail" in head):
            ni = head.index("name") + 1
            ei = (head.index("e-mail") if "e-mail" in head else head.index("e mail")) + 1
            by_name: dict[str, list[str]] = {}
            for fn, em in db.execute(select(User.full_name, User.email).where(User.status == "ACTIVE")).all():
                by_name.setdefault(_key(fn), []).append(em)
            swaps: dict[str, str | None] = {}
            for r in range(users_ws.max_row, 1, -1):
                email = str(users_ws.cell(r, ei).value)
                d = decisions.get(f"people|{email}")
                if d:
                    act = d.get("action")
                    if act == "map" and d.get("target"):
                        swaps[email] = d["target"]
                        users_ws.delete_rows(r)
                        found["people"] += 1
                    elif act == "skip":
                        swaps[email] = None
                        users_ws.delete_rows(r)
                        found["skipped"] += 1
                    elif act == "new":
                        real = _s(d.get("email")).lower()
                        if real and "@" in real and "replace-me" not in real:
                            swaps[email] = real
                            users_ws.cell(r, ei).value = real
                        if _s(d.get("name")):
                            users_ws.cell(r, ni).value = _s(d.get("name"))
                    continue
                hit = by_name.get(_key(users_ws.cell(r, ni).value), [])
                if len(hit) == 1:
                    swaps[email] = hit[0]
                    users_ws.delete_rows(r)
                    found["people"] += 1
            if swaps:
                for ws in wb.worksheets:
                    if ws is users_ws:
                        continue
                    for row in ws.iter_rows():
                        for c in row:
                            if isinstance(c.value, str) and "@" in c.value:
                                parts = [x.strip() for x in re.split(r"[,;\n]", c.value) if x.strip()]
                                new = [swaps[x] if x in swaps else x for x in parts]
                                new = [x for x in new if x]
                                if new != parts:
                                    c.value = ", ".join(new) if new else None
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue(), found


def prepare(db: Session, filename: str, data: bytes, cfg: dict | None) -> tuple[bytes, dict]:
    data, cfg = _as_setup(filename, data, cfg)
    if cfg.get("tracker") and "review" not in cfg:
        cfg["review"] = build_review(db, data)  # what the upload would do, before any decision is applied: shown on the screen for the user to check
    if cfg.get("tracker") and not cfg.get("matched"):
        data, found = _match_existing(db, data, cfg.get("decisions"))
        cfg["matched"] = found
    return _add_masters(db, filename, data, cfg), cfg


def _add_masters(db: Session, filename: str, data: bytes, cfg: dict | None) -> bytes:
    """When the project is set up from the screen (a project name was typed), products and locations named on the Tasks sheet that are not masters
    yet are added to the workbook as Products / Locations rows, so ONE sheet is enough to build the project with its masters."""
    if not _s((cfg or {}).get("project_name")) or not filename.lower().endswith(".xlsx"):
        return data
    import openpyxl

    grids = masters.load_grids(filename, data)
    tasks, found = table(grids, "Tasks")
    if not found:
        return data
    add_rows: dict[str, list[list[str]]] = {}
    for sheet, model, col in (("Products", Product, "Product"), ("Locations", Location, "Location")):
        wanted: dict[str, str] = {}
        for r in tasks:
            for x in (_list(_get(r, col)) if col == "Product" else [_s(_get(r, col))]):
                if x:
                    wanted.setdefault(x.lower(), x)
        known: set[str] = set()
        for c, n in db.execute(select(model.code, model.name)).all():
            known |= {str(c).lower(), str(n).lower()}
        g = next((g for g in grids if _n(g.name) == _n(sheet)), None)
        if g is not None:
            for row in table([g], sheet)[0]:
                known |= {_s(_get(row, "Code")).lower(), _s(_get(row, "Name")).lower()}
        used = {str(c).lower() for (c,) in db.execute(select(model.code)).all()}
        new = [v for k, v in wanted.items() if k not in known]
        if new:
            add_rows[sheet] = [[_slug(v, used), v] for v in new]
    if not add_rows:
        return data
    wb = openpyxl.load_workbook(io.BytesIO(data))
    for sheet, rows in add_rows.items():
        ws = next((w for w in wb.worksheets if _n(w.title) == _n(sheet)), None)
        if ws is None:
            ws = wb.create_sheet(sheet)
            ws.append(["Code", "Name"])
            for r in rows:
                ws.append(r)
        else:
            head = [_n(c.value) for c in ws[1]]
            if "code" not in head or "name" not in head:
                continue
            for code, nm in rows:
                line = [None] * len(head)
                line[head.index("code")], line[head.index("name")] = code, nm
                ws.append(line)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# ------------------------------------------------------------------------------------------------ parse and check
def parse(db: Session, grids: list, mrep: dict | None, cfg: dict | None = None) -> dict:
    """Reads every sheet, checks it against the database and against this same file, and returns what would be created plus the issues."""
    P: dict[str, Any] = {"issues": [], "users": [], "team": None, "calendar": None, "project": None, "milestones": [], "tasks": [], "deps": [], "found": {}, "rules": [], "approvals": [], "grids": []}
    add = lambda sev, sheet, row, col, msg: P["issues"].append({"severity": sev, "sheet": sheet, "row": row, "column": col, "message": msg})  # noqa: E731

    def planned(entity: str) -> set[str]:
        out: set[str] = set()
        for s in (mrep or {}).get("sheets", []):
            if s.get("entity") == entity:
                for r in s.get("rows", []):
                    if r["action"] in ("create", "update", "skip"):
                        out |= {_n(r["values"].get("code")), _n(r["values"].get("name"))}
        return out - {""}

    lenient = bool(_s((cfg or {}).get("project_name"))) or bool((cfg or {}).get("tracker")) or bool((cfg or {}).get("project_id"))  # set up from the screen: people must already exist, an unknown name is only left unassigned
    sev_p = "warning" if lenient else "error"

    # ---- users
    rows, P["found"]["Users"] = table(grids, "Users")
    if rows and lenient and not (cfg or {}).get("tracker"):
        add("warning", "Users", rows[0]["_row"], None, "The Users sheet is ignored: people must already be in the system. Add them under Users and access.")
        rows = []
    emails_in_file: dict[str, dict] = {}
    for r in rows:
        em, nm = _s(_get(r, "E-mail")).lower(), _s(_get(r, "Name"))
        at = _s(_get(r, "Account type")).lower() or "internal"
        if not nm or not EMAIL.match(em):
            add("error", "Users", r["_row"], "E-mail", "Each user needs a name and a valid e-mail address.")
            continue
        if em in emails_in_file:
            add("error", "Users", r["_row"], "E-mail", f"{em} appears twice in this sheet.")
            continue
        if at not in ACCOUNT_TYPES:
            add("error", "Users", r["_row"], "Account type", f"Account type must be one of: {', '.join(ACCOUNT_TYPES)}.")
            continue
        role = _s(_get(r, "Role"))
        if role and db.scalar(select(Role.id).where((func.lower(Role.code) == role.lower()) | (func.lower(Role.name) == role.lower()))) is None:
            add("error", "Users", r["_row"], "Role", f"Role '{role}' does not exist. Use a permission set from Users and access.")
        cust = _s(_get(r, "Customer"))
        if at == "customer":
            if not cust:
                add("error", "Users", r["_row"], "Customer", "A customer account needs its Customer.")
            elif db.scalar(select(Customer.id).where((func.lower(Customer.code) == cust.lower()) | (func.lower(Customer.name) == cust.lower()))) is None and _n(cust) not in planned("customers"):
                add("error", "Users", r["_row"], "Customer", f"Customer '{cust}' does not exist and is not on the Customers sheet.")
        wa = _s(_get(r, "WhatsApp"))
        if wa:
            from app.core.whatsapp import clean_number

            try:
                wa = clean_number(wa) or ""
            except ValueError as e:
                add("error", "Users", r["_row"], "WhatsApp", str(e))
        d = {"name": nm, "email": em, "type": at, "role": role, "designation": _s(_get(r, "Designation")) or None, "whatsapp": wa or None, "customer": cust, "exists": db.scalar(select(User.id).where(func.lower(User.email) == em)) is not None, "_row": r["_row"]}
        emails_in_file[em] = d
        P["users"].append(d)

    def person(text: str) -> str | None:
        """An e-mail or a full name -> the e-mail of a user that exists or is created by this file."""
        t = _s(text)
        if not t:
            return None
        if "@" in t:
            em = t.lower()
            return em if em in emails_in_file or db.scalar(select(User.id).where(func.lower(User.email) == em)) else None
        for d in P["users"]:
            if _n(d["name"]) == _n(t):
                return d["email"]
        u = db.scalars(select(User).where(func.lower(User.full_name) == t.lower())).all()
        return u[0].email if len(u) == 1 else None

    # ---- team
    rows, P["found"]["Team"] = table(grids, "Team")
    if rows:
        names = {_s(_get(r, "Team")) for r in rows}
        if len(names) != 1 or "" in names:
            add("error", "Team", rows[0]["_row"], "Team", "The Team sheet describes one team: every row needs the same Team name.")
        levels: list[str] = []
        members = []
        for r in rows:
            lv, who, rep = _s(_get(r, "Level")), _s(_get(r, "Person")), _s(_get(r, "Reports to"))
            if not lv or not who:
                add("error", "Team", r["_row"], "Level", "Each row needs a Level and a Person.")
                continue
            em = person(who)
            if em is None:
                add(sev_p, "Team", r["_row"], "Person", f"'{who}' is not a user in the system yet, so they are left out of the team. Add them under Users and access, then set the hierarchy from the project.")
                continue
            if lv not in levels:
                levels.append(lv)
            members.append({"level": lv, "email": em, "reports_to": person(rep) if rep else None, "reports_text": rep, "_row": r["_row"]})
            if rep and members[-1]["reports_to"] is None:
                add(sev_p, "Team", r["_row"], "Reports to", f"'{rep}' is not a user in the system yet, so it is left unassigned. Add them under Users and access, then assign later.")
        P["team"] = {"name": next(iter(names)) if len(names) == 1 else "", "levels": levels, "members": members}

    # ---- calendar
    rows, P["found"]["Calendar"] = table(grids, "Calendar")
    if rows:
        cname = {_s(_get(r, "Calendar")) for r in rows}
        if len(cname) != 1 or "" in cname:
            add("error", "Calendar", rows[0]["_row"], "Calendar", "The Calendar sheet describes one calendar: every row needs the same Calendar name.")
        offs: set[int] = set()
        hol = []
        for r in rows:
            for x in _list(_get(r, "Weekly offs")):
                k = x[:3].lower()
                if k in WEEKDAYS:
                    offs.add(WEEKDAYS[k])
                else:
                    add("error", "Calendar", r["_row"], "Weekly offs", f"'{x}' is not a weekday. Use Mon, Tue, Wed, Thu, Fri, Sat, Sun.")
            hd = _get(r, "Holiday date")
            if hd not in (None, ""):
                d = _date(hd)
                if d is None:
                    add("error", "Calendar", r["_row"], "Holiday date", f"'{hd}' is not a date.")
                else:
                    loc = _s(_get(r, "Location"))
                    if loc and db.scalar(select(Location.id).where((func.lower(Location.code) == loc.lower()) | (func.lower(Location.name) == loc.lower()))) is None and _n(loc) not in planned("locations"):
                        add("error", "Calendar", r["_row"], "Location", f"Location '{loc}' does not exist and is not on the Locations sheet.")
                    hol.append({"date": d, "name": _s(_get(r, "Holiday name")) or "Holiday", "location": loc or None})
        P["calendar"] = {"name": next(iter(cname)) if len(cname) == 1 else "", "offs": sorted(offs), "holidays": hol}

    # ---- project
    rows, P["found"]["Project"] = table(grids, "Project")
    cfg = cfg or {}
    pname, pcust = _s(cfg.get("project_name")), _s(cfg.get("customer"))
    if cfg.get("project_id") and not pname:  # an import started from a project's own Import button builds that project
        try:
            fp = db.get(Project, uuid.UUID(str(cfg["project_id"])))
        except ValueError:
            fp = None
        pname = fp.name if fp is not None else ""
    if pname:  # typed on the screen: the project is made from this name, the Project sheet becomes optional
        if not rows:
            rows = [{"_row": 0}]
            P["found"]["Project"] = True
        rows[0]["name"] = pname
        tk, _tf = table(grids, "Tasks")
        if not _s(rows[0].get("products")):
            rows[0]["products"] = ", ".join(dict.fromkeys(x for r in tk for x in _list(_get(r, "Product"))))
        if not _s(rows[0].get("sites")):
            rows[0]["sites"] = ", ".join(dict.fromkeys(_s(_get(r, "Location")) for r in tk if _s(_get(r, "Location"))))
        if pcust:
            rows[0]["customer"] = pcust
        if not _s(rows[0].get("code")):
            old = db.scalar(select(Project).where(func.lower(Project.name) == pname.lower()))
            if old is not None:
                rows[0]["code"] = old.code
                if not _s(rows[0].get("customer")):
                    rows[0]["customer"] = db.get(Customer, old.customer_id).code
    if len(rows) > 1:
        add("error", "Project", rows[1]["_row"], None, "The Project sheet needs exactly one row: one workbook sets up one project.")
    if rows:
        r = rows[0]
        pr = {"code": _s(_get(r, "Code")), "name": _s(_get(r, "Name")), "customer": _s(_get(r, "Customer")), "owner": _s(_get(r, "Owner")), "team": _s(_get(r, "Team")), "calendar": _s(_get(r, "Calendar")),
              "products": _list(_get(r, "Products")), "sites": _list(_get(r, "Sites")), "departments": _list(_get(r, "Departments")), "start": _date(_get(r, "Start")), "go_live": _date(_get(r, "Go-live")),
              "grace": 0, "date_rule": _s(_get(r, "Date rule")) or "pm_applies", "status": (_s(_get(r, "Status")) or "DRAFT").upper().replace(" ", "_"), "description": _s(_get(r, "Description")) or None,
              "stage": _s(_get(r, "Stage")) or None, "primary_site": _s(_get(r, "Primary site")), "_row": r["_row"]}
        existing = db.scalar(select(Project).where(func.lower(Project.code) == pr["code"].lower())) if pr["code"] else None
        if (cfg or {}).get("project_id"):  # started from an existing project's Import button: it is that project, whatever the file's Project sheet says
            try:
                forced = db.get(Project, uuid.UUID(str(cfg["project_id"])))
            except ValueError:
                forced = None
            if forced is not None:
                existing = forced
                pr["code"], pr["name"] = forced.code, forced.name
                fc = db.get(Customer, forced.customer_id)
                pr["customer"] = fc.code if fc else ""
        update = existing is not None
        pr["update"], pr["existing_id"] = update, existing.id if existing else None
        pr["has"] = {"grace": _get(r, "Grace days") not in (None, ""), "date_rule": bool(_s(_get(r, "Date rule"))), "status": bool(_s(_get(r, "Status")))}
        if not pr["name"] and not update:
            add("error", "Project", r["_row"], "Name", "The project needs a name.")
        if pr["code"] and not re.fullmatch(r"[A-Za-z0-9._-]{1,50}", pr["code"]):
            add("error", "Project", r["_row"], "Code", "Project code may use letters, numbers, - _ . only.")
        if update:
            P["issues"].append({"severity": "warning", "sheet": "Project", "row": r["_row"], "column": "Code", "message": f"Project {existing.code} already exists, so it will be UPDATED: new things are added and matching tasks are changed."})
            if pr["customer"]:
                cu = _find(db, Customer, pr["customer"])
                if cu is None or cu.id != existing.customer_id:
                    add("error", "Project", r["_row"], "Customer", "A project's customer cannot be changed by the workbook.")
        elif not pr["customer"] or (db.scalar(select(Customer.id).where((func.lower(Customer.code) == pr["customer"].lower()) | (func.lower(Customer.name) == pr["customer"].lower()))) is None and _n(pr["customer"]) not in planned("customers")):
            add("error", "Project", r["_row"], "Customer", f"Customer '{pr['customer']}' does not exist and is not on the Customers sheet." if pr["customer"] else "The project needs a customer.")
        for col, key in (("Start", "start"), ("Go-live", "go_live")):
            if _get(r, col) not in (None, "") and pr[key] is None:
                add("error", "Project", r["_row"], col, f"'{_get(r, col)}' is not a date.")
        if pr["start"] and pr["go_live"] and pr["go_live"] < pr["start"]:
            add("error", "Project", r["_row"], "Go-live", "Go-live is before the start date.")
        try:
            pr["grace"] = int(float(_get(r, "Grace days") or 0))
            if not 0 <= pr["grace"] <= 60:
                raise ValueError
        except (TypeError, ValueError):
            add("error", "Project", r["_row"], "Grace days", "Grace days must be a whole number from 0 to 60.")
        if pr["date_rule"] not in ("pm_applies", "always_request"):
            add("error", "Project", r["_row"], "Date rule", "Date rule must be pm_applies or always_request.")
        if pr["status"] not in PROJECT_STATUS:
            add("error", "Project", r["_row"], "Status", f"Status must be one of: {', '.join(PROJECT_STATUS)}.")
        if pr["owner"] and person(pr["owner"]) is None:
            add(sev_p, "Project", r["_row"], "Owner", f"Owner '{pr['owner']}' is not a user in the system yet, so the project starts without an owner.")
            pr["owner"] = ""
        if pr["team"] and not (P["team"] and _n(P["team"]["name"]) == _n(pr["team"])) and db.scalar(select(HierarchyTeam.id).where(func.lower(HierarchyTeam.name) == pr["team"].lower())) is None:
            add("error", "Project", r["_row"], "Team", f"Team '{pr['team']}' does not exist and is not on the Team sheet.")
        if pr["calendar"] and not (P["calendar"] and _n(P["calendar"]["name"]) == _n(pr["calendar"])) and db.scalar(select(Calendar.id).where(func.lower(Calendar.name) == pr["calendar"].lower())) is None:
            add("error", "Project", r["_row"], "Calendar", f"Calendar '{pr['calendar']}' does not exist and is not on the Calendar sheet.")
        for col, items, model, ent in (("Products", pr["products"], Product, "products"), ("Sites", pr["sites"], Location, "locations"), ("Departments", pr["departments"], Department, "departments")):
            for x in items:
                if db.scalar(select(model.id).where((func.lower(model.code) == x.lower()) | (func.lower(model.name) == x.lower()))) is None and _n(x) not in planned(ent):
                    add("error", "Project", r["_row"], col, f"{col[:-1] if col != 'Sites' else 'Site'} '{x}' does not exist and is not on its sheet in this file.")
        if pr["primary_site"] and db.scalar(select(Location.id).where((func.lower(Location.code) == pr["primary_site"].lower()) | (func.lower(Location.name) == pr["primary_site"].lower()))) is None and _n(pr["primary_site"]) not in planned("locations"):
            add("error", "Project", r["_row"], "Primary site", f"Site '{pr['primary_site']}' does not exist and is not on the Locations sheet.")
        P["project"] = pr

    # ---- milestones and tasks
    rows, P["found"]["Milestones"] = table(grids, "Milestones")
    seen_m: set[str] = set()
    for r in rows:
        m = _s(_get(r, "Milestone"))
        if not m:
            continue
        if _n(m) in seen_m:
            add("error", "Milestones", r["_row"], "Milestone", f"Milestone '{m}' appears twice.")
        seen_m.add(_n(m))
        P["milestones"].append(m)
    rows, P["found"]["Tasks"] = table(grids, "Tasks")
    if rows and P["project"] is None:
        add("error", "Tasks", rows[0]["_row"], None, "A Tasks sheet needs a Project sheet to put the tasks in.")
    by_name: dict[str, list[dict]] = {}
    for r in rows:
        ms, title = _s(_get(r, "Milestone")), _s(_get(r, "Task"))
        if not title:
            add("error", "Tasks", r["_row"], "Task", "Each row needs a task name.")
            continue
        if not ms:
            add("error", "Tasks", r["_row"], "Milestone", "Each task needs a milestone.")
            continue
        if _n(ms) not in seen_m:
            P["milestones"].append(ms)  # a milestone used only on the Tasks sheet is created too
            seen_m.add(_n(ms))
        st = _s(_get(r, "Status")).lower().replace(" ", "_") or "not_started"
        if st not in STATUSES:
            add("error", "Tasks", r["_row"], "Status", f"Status must be one of: {', '.join(STATUSES)}.")
        ot = _s(_get(r, "Owner type"))
        if ot and _n(ot) not in {x.lower() for x in OWNER_TYPES}:
            add("error", "Tasks", r["_row"], "Owner type", f"Owner type must be WFX, Customer or Partner.")
        resp, notif = [], []
        for col, target in (("Responsible", resp), ("Notification users", notif)):
            for x in _list(_get(r, col)):
                em = person(x)
                if em is None:
                    add(sev_p, "Tasks", r["_row"], col, f"'{x}' is not a user in the system yet, so it is left unassigned. Add them under Users and access, then assign later.")
                else:
                    target.append(em)
        s, f = _date(_get(r, "Start")), _date(_get(r, "Finish"))
        for col in ("Start", "Finish"):
            if _get(r, col) not in (None, "") and _date(_get(r, col)) is None:
                add("error", "Tasks", r["_row"], col, f"'{_get(r, col)}' is not a date.")
        dur = None
        if _get(r, "Duration (days)") not in (None, ""):
            try:
                dur = int(float(_get(r, "Duration (days)")))
                if dur < 1 or dur > 2000:
                    raise ValueError
            except (TypeError, ValueError):
                add("error", "Tasks", r["_row"], "Duration (days)", "Duration must be a whole number of working days, 1 or more.")
        if s and f and f < s:
            add("error", "Tasks", r["_row"], "Finish", "Finish is before start.")
        mode_raw = _s(_get(r, "Mode")).lower()
        mode = {"onsite": "onsite", "on-site": "onsite", "remote": "online", "online": "online"}.get(mode_raw) if mode_raw else None
        if mode_raw and mode is None:
            add("error", "Tasks", r["_row"], "Mode", "Mode must be Onsite or Remote.")
        a_s, a_f = _date(_get(r, "Actual start")), _date(_get(r, "Actual finish"))
        for col in ("Actual start", "Actual finish"):
            if _get(r, col) not in (None, "", "-") and _date(_get(r, col)) is None:
                add("error", "Tasks", r["_row"], col, f"'{_get(r, col)}' is not a date.")
        pct = None
        if _get(r, "Percent done") not in (None, ""):
            try:
                pct = int(float(str(_get(r, "Percent done")).replace("%", "")))
                if not 0 <= pct <= 100:
                    raise ValueError
            except (TypeError, ValueError):
                add("error", "Tasks", r["_row"], "Percent done", "Percent done must be a number from 0 to 100.")
        after = []
        for part in [x for x in re.split(r";", str(_get(r, "Depends on") or "")) if x.strip()]:
            m = re.match(r"^(.*?)(?:\s*([+-]\d+))?$", part.strip())
            after.append((m.group(1).strip(), int(m.group(2)) if m.group(2) else 0))
        prod = _s(_get(r, "Product"))
        if prod and db.scalar(select(Product.id).where((func.lower(Product.code) == prod.lower()) | (func.lower(Product.name) == prod.lower()))) is None and _n(prod) not in planned("products"):
            add("error", "Tasks", r["_row"], "Product", f"Product '{prod}' does not exist and is not on the Products sheet.")
        t = {"milestone": ms, "title": title, "parent": _s(_get(r, "Parent task")), "responsible": resp, "notification": notif, "owner_type": next((x for x in OWNER_TYPES if _n(x) == _n(ot)), None),
             "product": prod or None, "start": s, "finish": f, "duration": dur, "status": st, "remarks": _s(_get(r, "Remarks")) or None, "_row": r["_row"],
             "location": _s(_get(r, "Location")) or None, "mode": mode, "a_start": a_s, "a_finish": a_f, "percent": pct, "after": after, "dep_text": None, "details": []}
        P["tasks"].append(t)
        by_name.setdefault(_n(title), []).append(t)
    _teggra(grids, P, add, person)
    by_name = {}
    for t in P["tasks"]:
        by_name.setdefault(_n(t["title"]), []).append(t)
    for t in P["tasks"]:
        if t["parent"]:
            hit = [x for x in by_name.get(_n(t["parent"]), []) if x is not t and x["milestone"].lower() == t["milestone"].lower()] or [x for x in by_name.get(_n(t["parent"]), []) if x is not t]
            if len(hit) != 1:
                add("error", "Tasks", t["_row"], "Parent task", f"Parent task '{t['parent']}' " + ("is not on the Tasks sheet." if not hit else "matches more than one task; give each parent a unique name."))
            else:
                t["_parent"] = hit[0]
                p = hit[0]
                while p is not None:  # no loops
                    if p is t:
                        add("error", "Tasks", t["_row"], "Parent task", "A task cannot be its own ancestor.")
                        break
                    p = p.get("_parent")

    # ---- dependencies: the Dependencies sheet, "Depends on" typed on the task rows, and names found in the Teggra Dependencies text
    rows, P["found"]["Dependencies"] = table(grids, "Dependencies")
    edges: dict[int, set[int]] = {}
    idx = {id(t): i for i, t in enumerate(P["tasks"])}
    seen_pairs: set[tuple[int, int]] = set()
    for t in P["tasks"]:
        for name, lag in t["after"]:
            hit = by_name.get(_n(name), [])
            if len(hit) != 1 or hit[0] is t:
                if t["dep_text"] is None:  # Teggra free text: kept as a note when it names no single task
                    add("error", "Tasks", t["_row"], "Depends on", f"'{name}' " + ("is not on the Tasks sheet." if not hit else "matches more than one task; give each a unique name." if len(hit) > 1 else "is the task itself."))
                continue
            if (id(t), id(hit[0])) not in seen_pairs:
                seen_pairs.add((id(t), id(hit[0])))
                P["deps"].append({"task": t, "pred": hit[0], "lag": lag, "_row": t["_row"]})
                edges.setdefault(idx[id(hit[0])], set()).add(idx[id(t)])
    for r in rows:
        a, b = _s(_get(r, "Task")), _s(_get(r, "Depends on"))
        ta, tb = by_name.get(_n(a), []), by_name.get(_n(b), [])
        if len(ta) != 1 or len(tb) != 1:
            add("error", "Dependencies", r["_row"], "Task" if len(ta) != 1 else "Depends on", f"'{a if len(ta) != 1 else b}' " + ("is not on the Tasks sheet." if not (ta if len(ta) != 1 else tb) else "matches more than one task; give each a unique name."))
            continue
        try:
            lag = int(float(_get(r, "Lag days") or 0))
        except (TypeError, ValueError):
            add("error", "Dependencies", r["_row"], "Lag days", "Lag days must be a whole number.")
            continue
        if ta[0] is tb[0]:
            add("error", "Dependencies", r["_row"], "Task", "A task cannot depend on itself.")
            continue
        if (id(ta[0]), id(tb[0])) in seen_pairs:
            continue
        seen_pairs.add((id(ta[0]), id(tb[0])))
        P["deps"].append({"task": ta[0], "pred": tb[0], "lag": lag, "_row": r["_row"]})
        edges.setdefault(idx[id(tb[0])], set()).add(idx[id(ta[0])])
    # a loop in the dependencies would never schedule
    color: dict[int, int] = {}

    def dfs(n: int) -> bool:
        color[n] = 1
        for m in edges.get(n, ()):
            if color.get(m) == 1 or (color.get(m) is None and dfs(m)):
                return True
        color[n] = 2
        return False

    if any(color.get(n) is None and dfs(n) for n in list(edges)):
        add("error", "Dependencies", None, None, "The dependencies form a loop (A waits for B, B waits for A). Remove one link.")

    # ---- detail lines under tasks
    rows, P["found"]["Details"] = table(grids, "Details")
    for r in rows:
        name = _s(_get(r, "Task"))
        hit = by_name.get(_n(name), [])
        if len(hit) != 1:
            add("error", "Details", r["_row"], "Task", f"'{name}' " + ("is not on the Tasks sheet." if not hit else "matches more than one task; give each a unique name."))
            continue
        who = _s(_get(r, "Responsibility"))
        em = person(who) if who else None
        if who and em is None:
            add(sev_p, "Details", r["_row"], "Responsibility", f"'{who}' is not a user in the system yet, so it is left unassigned. Add them under Users and access, then assign later.")
        pl, ac = _date(_get(r, "Planned date")), _date(_get(r, "Actual date"))
        for col, v, d in (("Planned date", _get(r, "Planned date"), pl), ("Actual date", _get(r, "Actual date"), ac)):
            if v not in (None, "", "-") and d is None:
                add("error", "Details", r["_row"], col, f"'{v}' is not a date.")
        st = _s(_get(r, "Status"))
        if st and st.lower() not in DETAIL_STATUS:
            add("error", "Details", r["_row"], "Status", "Status must be Open, In progress, Done or Blocked.")
        if not _s(_get(r, "Item")):
            add("error", "Details", r["_row"], "Item", "Each detail line needs an Item.")
        hit[0]["details"].append({"item": _s(_get(r, "Item")), "who": em, "planned": pl, "actual": ac, "status": DETAIL_STATUS.get(st.lower()) if st else None, "remarks": _s(_get(r, "Remarks")) or None})

    # ---- free-form grids: every sheet named "Grid ..."
    P["grids"] = []
    taken = {id(t) for t in P["tasks"] if t["details"]}
    for g in grids:
        if not _n(g.name).startswith("grid") or not g.rows:
            continue
        hi = next((i for i in range(min(6, len(g.rows))) if sum(1 for c in g.rows[i] if _s(c)) >= 2), None)
        if hi is None:
            add("error", g.name, 1, None, "No heading row found in the first rows.")
            continue
        heads = [_s(c) for c in g.rows[hi]]
        tcol = next((j for j, h in enumerate(heads) if _n(h) == "task"), None)
        if tcol is None:
            add("error", g.name, hi + 1, "Task", "The first column must be 'Task': the name of the task this grid belongs to.")
            continue
        cols = [(j, h) for j, h in enumerate(heads) if h and j != tcol]
        if len(cols) > 40:
            add("error", g.name, hi + 1, None, "A grid can have at most 40 columns besides Task.")
            continue
        keys, used = {}, set()
        for j, h in cols:
            k = re.sub(r"[^a-z0-9]+", "_", h.lower()).strip("_")[:34] or f"col{j}"
            base, n = k, 2
            while k in used:
                k, n = f"{base}_{n}", n + 1
            used.add(k)
            keys[j] = k
        body = [(ri + 1, row) for ri, row in enumerate(g.rows) if ri > hi and any(_s(c) for c in row)]
        owner = None
        for rn, row in body:
            name = _s(row[tcol]) if tcol < len(row) else ""
            hit = by_name.get(_n(name), [])
            if len(hit) != 1:
                add("error", g.name, rn, "Task", f"'{name}' " + ("is not on the Tasks sheet." if not hit else "matches more than one task; give each a unique name."))
                owner = False
                break
            if owner is None:
                owner = hit[0]
            elif owner is not hit[0]:
                add("error", g.name, rn, "Task", "One grid belongs to one task: every row of this sheet must name the same task.")
                owner = False
                break
        if not body or owner is False:
            continue
        if id(owner) in taken:
            add("error", g.name, body[0][0], "Task", f"'{owner['title']}' already has a detail grid: a task can have one.")
            continue
        taken.add(id(owner))
        columns, data_rows = [], [dict() for _ in body]
        for j, h in cols:
            vals = [(row[j] if j < len(row) else None) for _, row in body]
            full = [v for v in vals if _s(v) not in ("", "-", "–", "—")]
            typ, opts = "text", None
            if full:
                if sum(isinstance(v, (date, datetime)) for v in full) >= max(1, len(full) * 0.6):
                    typ = "date"
                elif all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in full):
                    typ = "number"
                elif re.search(r"responsib|spoc|assignee|owner|executor|reviewer", h, re.I) and sum(1 for v in full if person(_s(v))) >= len(full) * 0.6:
                    typ = "person"
                else:
                    uniq = sorted({_s(v) for v in full})
                    if len(body) >= 10 and 2 <= len(uniq) <= 8 and all(len(u) <= 60 for u in uniq):
                        typ, opts = "select", uniq
                    elif any(len(_s(v)) > 120 for v in full):
                        typ = "longtext"
            col = {"key": keys[j], "label": h[:80], "type": typ}
            if opts:
                col["options"] = opts
            columns.append(col)
            for d, v in zip(data_rows, vals):
                if _s(v) in ("", "-", "–", "—"):
                    continue
                if typ == "date":
                    dv = _date(v)
                    if dv:
                        d[keys[j]] = dv.isoformat()
                elif typ == "number":
                    d[keys[j]] = v
                elif typ == "person":
                    em = person(_s(v))
                    d[keys[j]] = em if em else None
                else:
                    d[keys[j]] = _s(v)[:4000 if typ == "longtext" else 500]
        title = re.sub(r"^grid[\s:_-]*", "", g.name, flags=re.I).strip() or "Details"
        P["grids"].append({"task": owner, "title": title[:200], "columns": columns, "rows": [{k: v for k, v in d.items() if v is not None} for d in data_rows], "sheet": g.name})

    # ---- risks, issues, decisions, assumptions
    rows, P["found"]["Register"] = table(grids, "Register")
    P["register"] = []
    for r in rows:
        kind = _s(_get(r, "Kind")).lower()
        if kind not in REGISTER_STATUS:
            add("error", "Register", r["_row"], "Kind", "Kind must be risk, issue, decision or assumption.")
            continue
        if not _s(_get(r, "Title")):
            add("error", "Register", r["_row"], "Title", "Each register item needs a title.")
            continue
        own = _s(_get(r, "Owner"))
        em = person(own) if own else None
        if own and em is None:
            add(sev_p, "Register", r["_row"], "Owner", f"'{own}' is not a user in the system yet, so it is left unassigned. Add them under Users and access, then assign later.")
        lv = {}
        for col in ("Impact", "Likelihood"):
            v = _s(_get(r, col)).lower()
            if v and v not in LEVELS:
                add("error", "Register", r["_row"], col, f"{col} must be low, medium or high.")
            lv[col] = v or None
        due = _date(_get(r, "Due"))
        if _get(r, "Due") not in (None, "") and due is None:
            add("error", "Register", r["_row"], "Due", f"'{_get(r, 'Due')}' is not a date.")
        tk = _s(_get(r, "Task"))
        link = by_name.get(_n(tk), []) if tk else []
        if tk and len(link) != 1:
            add("error", "Register", r["_row"], "Task", f"'{tk}' " + ("is not on the Tasks sheet." if not link else "matches more than one task."))
        P["register"].append({"kind": kind, "title": _s(_get(r, "Title")), "owner": em, "impact": lv["Impact"], "likelihood": lv["Likelihood"], "due": due, "response": _s(_get(r, "Mitigation")) or None, "task": link[0] if len(link) == 1 else None})
    # ---- automation rules
    rows, P["found"]["Rules"] = table(grids, "Rules")
    known_ms = {_n(m) for m in P["milestones"]}
    if P["project"] and P["project"]["update"]:
        known_ms |= {_n(ph.name) for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == P["project"]["existing_id"]))}
    for r in rows:
        nm = _s(_get(r, "Name"))
        trig = TRIGGER_WORDS.get(_n(_get(r, "When")).replace("_", " "))
        act = _n(_get(r, "Action")).replace(" ", "_")
        if len(nm) < 2:
            add("error", "Rules", r["_row"], "Name", "Each rule needs a name.")
            continue
        if trig is None:
            add("error", "Rules", r["_row"], "When", "When must be: status changed, finish moved later or task created.")
            continue
        if act not in ("notify", "flag_risk"):
            add("error", "Rules", r["_row"], "Action", "Action must be notify or flag risk.")
            continue
        cond: dict = {}
        to = _s(_get(r, "Status becomes")).lower().replace(" ", "_")
        if trig == "status_changed" and to:
            if to not in CATEGORIES:
                add("error", "Rules", r["_row"], "Status becomes", f"Status must be one of: {', '.join(CATEGORIES)}.")
            cond["to_category"] = to
        if trig == "finish_moved_later":
            try:
                cond["min_days"] = int(float(_get(r, "Moved later by (days)") or 1))
                if not 1 <= cond["min_days"] <= 365:
                    raise ValueError
            except (TypeError, ValueError):
                add("error", "Rules", r["_row"], "Moved later by (days)", "Use a whole number from 1 to 365.")
        ms = _s(_get(r, "Milestone"))
        if ms and _n(ms) not in known_ms:
            add("error", "Rules", r["_row"], "Milestone", f"Milestone '{ms}' is not in this file or the project.")
        tell = []
        for x in _list(_get(r, "Tell")):
            em = person(x)
            if em is None:
                add(sev_p, "Rules", r["_row"], "Tell", f"'{x}' is not a user in the system yet, so it is left unassigned. Add them under Users and access, then assign later.")
            else:
                tell.append(em)
        if act == "notify" and not tell:
            add("error", "Rules", r["_row"], "Tell", "A notify rule needs at least one person to tell.")
        P["rules"].append({"name": nm, "trigger": trig, "condition": cond, "milestone": ms or None, "action": act, "tell": tell, "message": _s(_get(r, "Message")) or None,
                           "enabled": _n(_get(r, "On")) not in ("no", "false", "0", "off")})
    # ---- approvals
    rows, P["found"]["Approvals"] = table(grids, "Approvals")
    for r in rows:
        tk, who = _s(_get(r, "Task")), _s(_get(r, "Approver"))
        hit = by_name.get(_n(tk), [])
        em = person(who) if who else None
        if len(hit) != 1:
            add("error", "Approvals", r["_row"], "Task", f"'{tk}' " + ("is not on the Tasks sheet." if not hit else "matches more than one task; give each a unique name."))
        elif em is None:
            add(sev_p if who else "error", "Approvals", r["_row"], "Approver", f"'{who}' is not a user in the system yet, so no approval is asked." if who else "Each request needs an approver.")
        else:
            P["approvals"].append({"task": hit[0], "approver": em, "note": _s(_get(r, "Note")) or None})
    return P


def _teggra(grids: list, P: dict, add, person) -> None:
    """Reads the Teggra plan layout (Detailed Project Plan-A) as tasks: a Phase-only row is a milestone heading, every other row is a task."""
    g = next((g for g in grids if _n(g.name) == _n(teggra_template.SHEET)), None)
    if g is None:
        return
    P["found"]["Teggra"] = True
    hi = next((i for i in range(min(6, len(g.rows))) if any(_n(c) == "task / activity" for c in g.rows[i])), None)
    if hi is None:
        add("error", teggra_template.SHEET, 1, None, "The heading row (with 'Task / Activity') was not found in the first rows.")
        return
    head = {_n(c): j for j, c in enumerate(g.rows[hi]) if c not in (None, "")}
    for need in ("phase", "task / activity"):
        if need not in head:
            add("error", teggra_template.SHEET, hi + 1, need, f"The column '{need}' is missing.")
            return
    seen = {_n(m) for m in P["milestones"]}
    phase = ""
    for ri in range(hi + 1, len(g.rows)):
        row = g.rows[ri]
        if not any(_s(c) for c in row):
            continue
        n = ri + 1

        def cell(h):
            j = head.get(h)
            return row[j] if j is not None and j < len(row) else None
        ph, title = _s(cell("phase")), _s(cell("task / activity"))
        if ph:
            phase = ph
        if not title:
            if ph and _n(ph) not in seen:
                P["milestones"].append(ph)
                seen.add(_n(ph))
            continue
        ms = phase or "Plan"
        if _n(ms) not in seen:
            P["milestones"].append(ms)
            seen.add(_n(ms))
        st_raw = _s(cell("status")).lower()
        st = TEGGRA_STATUS.get(st_raw, "not_started")
        if st_raw and st_raw not in TEGGRA_STATUS:
            add("error", teggra_template.SHEET, n, "Status", "Status must be Done, Not Started or In-Progress.")
        s, f = _date(cell("start date")), _date(cell("end date"))
        for col, v, d in (("Start Date", cell("start date"), s), ("End Date", cell("end date"), f)):
            if v not in (None, "") and d is None:
                add("error", teggra_template.SHEET, n, col, f"'{v}' is not a date. Use a real Excel date.")
        if s and f and f < s:
            add("error", teggra_template.SHEET, n, "End Date", "End Date is before the start.")
        dur = None
        try:
            dur = int(float(cell("duration (days)"))) if _s(cell("duration (days)")) not in ("", "-") else None
        except (TypeError, ValueError):
            add("error", teggra_template.SHEET, n, "Duration (Days)", "Duration must be a whole number of days.")
        a_s = _date(cell("actual start date")) if _s(cell("actual start date")) not in ("", "-", "–", "—") else None
        a_f = _date(cell("actual end date")) if _s(cell("actual end date")) not in ("", "-", "–", "—") else None
        mode = {"onsite": "onsite", "remote": "online"}.get(_s(cell("onsite/remote")).lower())
        who, unmatched = [], []
        for x in [y for y in re.split(r"[,;&/]| and ", _s(cell("resource name"))) if y.strip()]:
            em = person(x)
            (who.append(em) if em else unmatched.append(x.strip()))
        notes = _s(cell("remarks / notes"))
        if unmatched:
            notes = (notes + " " if notes else "") + "Resources: " + ", ".join(unmatched)
        dep_text = _s(cell("dependencies"))
        after = [(x.strip(), 0) for x in re.split(r"[,;]", dep_text) if x.strip()] if dep_text else []
        P["tasks"].append({"milestone": ms, "title": title, "parent": "", "responsible": who, "notification": [], "owner_type": _s(cell("responsible party")) or None, "product": None, "start": s, "finish": f,
                           "duration": dur, "status": st, "remarks": notes or None, "_row": n, "location": _s(cell("location")) or None, "mode": mode, "a_start": a_s, "a_finish": a_f,
                           "percent": 100 if st == "done" else None, "after": after, "dep_text": dep_text or None, "details": [], "source": "teggra"})


def _mcfg(cfg: dict, grids: list | None = None) -> dict:
    """The Master Import must only look at the master sheets: our own sheets are switched off for it."""
    out = dict(cfg)
    sheets = dict(out.get("sheets") or {})
    for name in [*OWN_SHEETS, "Read me", *[g.name for g in (grids or []) if _n(g.name).startswith("grid")]]:
        sheets[name] = {"enabled": False}
    out["sheets"] = sheets
    return out


def analyze(db: Session, user: User, filename: str, data: bytes, cfg: dict | None = None) -> dict[str, Any]:
    data, cfg = prepare(db, filename, data, cfg)
    grids = masters.load_grids(filename, data)
    mrep = masters.public(masters.analyze(db, filename, data, _mcfg(cfg, grids)))
    entity_sheets = [s for s in mrep["sheets"] if s["entity"]]
    P = parse(db, grids, mrep, cfg)
    blocking: list[str] = []
    if mrep.get("blocking"):
        blocking.append("The master data sheets have problems to fix first: " + "; ".join(mrep["blocking"][:2]))
    if entity_sheets and mrep["rejected"] and not cfg.get("confirm_rejected"):
        blocking.append(f"{mrep['rejected']} master row(s) are rejected. Fix them, or confirm leaving them out.")
    errors = [i for i in P["issues"] if i["severity"] == "error"]
    if errors:
        blocking.append(f"{len(errors)} problem(s) to fix in the people, team, calendar, project or plan sheets.")
    if not any(P["found"].values()) and not entity_sheets:
        blocking.append("None of the setup sheets were found. Download the template and fill it in.")
    if P["users"] and "users:write" not in user.permission_codes and not user.is_admin:
        blocking.append("Creating users needs the Users permission.")
    counts = {"users_new": sum(1 for u in P["users"] if not u["exists"]), "users_existing": sum(1 for u in P["users"] if u["exists"]), "team": bool(P["team"]), "team_people": len(P["team"]["members"]) if P["team"] else 0,
              "calendar": bool(P["calendar"]), "holidays": len(P["calendar"]["holidays"]) if P["calendar"] else 0, "project": bool(P["project"]), "milestones": len(P["milestones"]),
              "tasks": len(P["tasks"]), "subtasks": sum(1 for t in P["tasks"] if t["parent"]), "dependencies": len(P["deps"]),
              "assigned": sum(1 for t in P["tasks"] if t["responsible"]), "unassigned": sum(1 for t in P["tasks"] if not t["responsible"]),
              "teggra_rows": sum(1 for t in P["tasks"] if t.get("source") == "teggra"), "rules": len(P["rules"]), "approvals": len(P["approvals"]), "updating": bool(P["project"] and P["project"]["update"]), "details": sum(len(t["details"]) for t in P["tasks"]), "grids": len(P["grids"]), "grid_rows": sum(len(x["rows"]) for x in P["grids"]), "register": len(P["register"])}
    needs = any(sh["summary"].get("create", 0) or sh["summary"].get("update", 0) for sh in entity_sheets)
    out_review = cfg.get("review")
    return {"review": out_review, "masters": {"sheets": entity_sheets, "can_commit": mrep["can_commit"], "rejected": mrep["rejected"], "needs_commit": needs}, "counts": counts, "issues": P["issues"][:300], "blocking": blocking, "can_commit": not blocking}


# ------------------------------------------------------------------------------------------------ creating it all
def _find(db: Session, model, text: str):
    t = text.lower()
    return db.scalar(select(model).where((func.lower(model.code) == t) | (func.lower(model.name) == t)))


def commit(db: Session, user: User, filename: str, data: bytes, cfg: dict | None = None) -> dict[str, Any]:
    from app.api.hierarchy import link_team, seed_for_new_project
    from app.api.plan import _apply_status, _snap_dates, set_people
    from app.api.projects import _ensure_membership, _set_children, _set_departments
    from app.api.calendars import project_workcal
    from app.core import workdays as wd
    from app.core.escalation import notify
    from app.core.master_rules import next_code
    from app.core.security import hash_password
    from app.core.whatsapp import clean_number
    from app.db.base import utcnow

    data, cfg = prepare(db, filename, data, cfg)
    grids = masters.load_grids(filename, data)
    rep = analyze(db, user, filename, data, cfg)
    if not rep["can_commit"]:
        raise SetupError("Problems remain: " + "; ".join(rep["blocking"]))
    result: dict[str, Any] = {"masters": None, "credentials": [], "warnings": []}
    reviewed = bool(cfg.get("decisions") is not None and not cfg.get("draft"))  # the user checked the mapping on the review screen, so what is new is approved
    before = {m: set(db.scalars(select(m.id))) for m in (Customer, Product, Location, Department)} if cfg.get("tracker") and not reviewed else None
    if rep["masters"]["needs_commit"]:  # a master sheet whose rows all exist already needs no saving
        result["masters"] = masters.commit(db, user, filename, data, _mcfg(cfg, grids))  # saved on its own; harmless and reusable if the rest fails
    if before is not None:  # what a tracker upload created is a draft until someone reviews it
        from app.core.master_rules import set_status

        drafts = {"customers": 0, "products": 0, "locations": 0, "departments": 0}
        for m, kind in ((Customer, "customers"), (Product, "products"), (Location, "locations"), (Department, "departments")):
            for o in db.scalars(select(m).where(m.id.not_in(before[m]) if before[m] else m.id.is_not(None))):
                set_status(o, "DRAFT")
                drafts[kind] += 1
        db.commit()
        result["drafts"] = drafts
        result["matched"] = cfg.get("matched") or {}
    elif cfg.get("tracker"):
        result["matched"] = cfg.get("matched") or {}
    grids = masters.load_grids(filename, data)
    P = parse(db, grids, None, cfg)
    if any(i["severity"] == "error" for i in P["issues"]):  # references to masters just created now resolve from the database
        raise SetupError("Problems remain: " + "; ".join(i["message"] for i in P["issues"][:3]))
    try:
        # ---- users
        by_email: dict[str, User] = {}
        for d in P["users"]:
            u = db.scalar(select(User).where(func.lower(User.email) == d["email"]))
            if u is None:
                role = db.scalar(select(Role).where((func.lower(Role.code) == (d["role"] or DEFAULT_ROLE[d["type"]]).lower()) | (func.lower(Role.name) == (d["role"] or "").lower())))
                if role is None:
                    raise SetupError(f"The permission set for {d['email']} was not found.")
                pw = secrets.token_urlsafe(9) + "aA1"
                cust = _find(db, Customer, d["customer"]) if d["customer"] else None
                u = User(email=d["email"], full_name=d["name"], password_hash=hash_password(pw), role_id=role.id, account_type=d["type"], designation=d["designation"],
                         whatsapp_number=d["whatsapp"], customer_id=cust.id if cust else None, must_change_password=True, password_changed_at=utcnow(),
                         status="PENDING" if cfg.get("tracker") and not (reviewed and "replace-me" not in d["email"]) else "ACTIVE")  # a person found in a tracker cannot sign in or be notified until someone approves them
                db.add(u)
                db.flush()
                if u.status == "ACTIVE":
                    result["credentials"].append({"name": d["name"], "email": d["email"], "password": pw})
                else:
                    result.setdefault("draft_people", []).append({"name": d["name"], "email": d["email"]})
            by_email[d["email"]] = u

        def user_of(email: str) -> User:
            u = by_email.get(email) or db.scalar(select(User).where(func.lower(User.email) == email))
            by_email[email] = u
            return u
        # ---- team
        team = None
        if P["team"]:
            T = P["team"]
            team = db.scalar(select(HierarchyTeam).where(func.lower(HierarchyTeam.name) == T["name"].lower()))
            if team is None:
                team = HierarchyTeam(name=T["name"], description="Created by the setup workbook")
                db.add(team)
                db.flush()
                lv_obj: dict[str, HierarchyTeamLevel] = {}
                for pos, lv in enumerate(T["levels"], 1):
                    lv_obj[lv] = HierarchyTeamLevel(team_id=team.id, name=lv, position=pos)
                    db.add(lv_obj[lv])
                db.flush()
                rank = {lv: i for i, lv in enumerate(T["levels"])}
                seen = set()
                for i, m in enumerate(T["members"]):
                    u = user_of(m["email"])
                    if u.id in seen:
                        continue
                    seen.add(u.id)
                    boss = user_of(m["reports_to"]) if m["reports_to"] else None
                    boss_ok = boss is not None and any(x["email"] == m["reports_to"] and rank[x["level"]] < rank[m["level"]] for x in T["members"])
                    db.add(HierarchyTeamMember(team_id=team.id, level_id=lv_obj[m["level"]].id, user_id=u.id, position=i, reports_to_user_id=boss.id if boss_ok else None))
                db.flush()
            else:
                result["warnings"].append(f"Team '{T['name']}' already exists, so it was used as it is.")
        # ---- calendar
        cal = None
        if P["calendar"]:
            C = P["calendar"]
            cal = db.scalar(select(Calendar).where(func.lower(Calendar.name) == C["name"].lower()))
            if cal is None:
                cal = Calendar(name=C["name"], description="Created by the setup workbook")
                db.add(cal)
                db.flush()
                for wdx in C["offs"]:
                    db.add(CalendarWeeklyOff(calendar_id=cal.id, weekday=wdx))
            have = {(h.date, h.type, h.location_id) for h in cal.holidays}
            for h in C["holidays"]:
                loc = _find(db, Location, h["location"]) if h["location"] else None
                key = (h["date"], "LOCATION" if loc else "PUBLIC", loc.id if loc else None)
                if key not in have:
                    db.add(CalendarHoliday(calendar_id=cal.id, date=h["date"], name=h["name"], type=key[1], location_id=key[2]))
                    have.add(key)
            db.flush()
            db.refresh(cal)  # so the working-day maths below sees the weekly offs and holidays just added
        out: dict[str, Any] = {"users": len(P["users"]), "team": team.name if team else None, "calendar": cal.name if cal else None}
        # ---- project: created, or (when the code already exists) updated
        if P["project"]:
            from app.api.hierarchy import _grant_if_missing
            from app.api.rollup import _move
            from app.models import AutomationRule, ProjectLocation, ProjectProduct, TaskApproval, WorkItemPerson

            pr = P["project"]
            update = pr["update"]
            tteam = team if (team and pr["team"] and _n(team.name) == _n(pr["team"])) else (db.scalar(select(HierarchyTeam).where(func.lower(HierarchyTeam.name) == pr["team"].lower())) if pr["team"] else team)
            tcal = cal if (cal and pr["calendar"] and _n(cal.name) == _n(pr["calendar"])) else (db.scalar(select(Calendar).where(func.lower(Calendar.name) == pr["calendar"].lower())) if pr["calendar"] else cal)
            owner = user_of(person_email(P, db, pr["owner"])) if pr["owner"] else None
            everyone = {u.id for u in by_email.values() if u is not None}
            for t in P["tasks"]:
                for em in t["responsible"] + t["notification"]:
                    everyone.add(user_of(em).id)
            for ap in P["approvals"]:
                everyone.add(user_of(ap["approver"]).id)
            for gr in P["grids"]:
                for c in gr["columns"]:
                    if c["type"] == "person":
                        for d in gr["rows"]:
                            if d.get(c["key"]):
                                everyone.add(user_of(d[c["key"]]).id)
            for ru in P["rules"]:
                for em in ru["tell"]:
                    everyone.add(user_of(em).id)
            prod_ids = [_find(db, Product, x).id for x in pr["products"]]
            site_ids = [_find(db, Location, x).id for x in pr["sites"]]
            dept_ids = [_find(db, Department, x).id for x in pr["departments"]]
            if update:
                project = db.get(Project, pr["existing_id"])
                if cfg.get("mode") == "overwrite":
                    from app.core.versions import save_and_clear_plan

                    ver = save_and_clear_plan(db, project.id, user, filename)
                    result["version_saved"] = {"version": ver.version, "rows": ver.summary or {}}
                if pr["name"]:
                    project.name = pr["name"]
                if owner is not None:
                    project.manager_id = owner.id
                    _ensure_membership(db, owner, project.id)
                if pr["start"]:
                    project.start_date = pr["start"]
                if pr["go_live"]:
                    project.target_go_live = pr["go_live"]
                if pr["has"]["grace"]:
                    project.delay_grace_days = pr["grace"]
                if pr["has"]["date_rule"]:
                    project.date_rule = pr["date_rule"]
                if pr["has"]["status"]:
                    project.status = pr["status"]
                if pr["description"]:
                    project.description = pr["description"]
                if pr["primary_site"]:
                    project.primary_location_id = _find(db, Location, pr["primary_site"]).id
                if tcal is not None:
                    project.calendar_id = tcal.id
                if prod_ids or site_ids:  # what the sheet lists is ADDED to what the project already has
                    _set_children(db, project, list({*(x.product_id for x in project.products), *prod_ids}), list({*db.scalars(select(ProjectLocation.location_id).where(ProjectLocation.project_id == project.id)), *site_ids}))
                if dept_ids:
                    from app.api.projects import _dept_ids

                    _set_departments(db, project, list({*_dept_ids(db, project), *dept_ids}))
                db.flush()
                if tteam is not None and project.team_id != tteam.id:
                    link_team(db, project, tteam.id)
                for uid in everyone:
                    _grant_if_missing(db, project, db.get(User, uid))
                db.flush()
            else:
                cust = _find(db, Customer, pr["customer"])
                code = pr["code"] or next_code(db, Project, "PRJ")
                project = Project(code=code, name=pr["name"], customer_id=cust.id, manager_id=owner.id if owner else None, start_date=pr["start"], target_go_live=pr["go_live"],
                                  delay_grace_days=pr["grace"], calendar_id=tcal.id if tcal else None, status=pr["status"], created_by=user.id, date_rule=pr["date_rule"], description=pr["description"],
                                  primary_location_id=_find(db, Location, pr["primary_site"]).id if pr["primary_site"] else None)
                db.add(project)
                db.flush()
                _set_children(db, project, prod_ids, site_ids)
                _set_departments(db, project, dept_ids)
                _ensure_membership(db, owner, project.id)
                db.flush()  # so the access checks below see the owner's grant and do not add it twice
                db.add(ProjectWorkspace(project_id=project.id))
                if tteam is not None:
                    link_team(db, project, tteam.id)
                    db.flush()
                seed_for_new_project(db, project, list(everyone), None)
                db.flush()
            # ---- milestones and tasks
            phase_of: dict[str, ProjectPhase] = {_n(ph.name): ph for ph in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project.id))} if update else {}
            top = max((ph.sort_order or 0 for ph in phase_of.values()), default=0)
            for m in P["milestones"]:
                if _n(m) not in phase_of:
                    top += 1
                    phase_of[_n(m)] = ProjectPhase(project_id=project.id, name=m, sort_order=top)
                    db.add(phase_of[_n(m)])
            db.flush()
            cal_w = project_workcal(db, project)
            existing_tasks = {(w.phase_id, _n(w.title)): w for w in db.scalars(select(WorkItem).where(WorkItem.project_id == project.id, WorkItem.deleted_at.is_(None)))} if update else {}
            made: dict[int, WorkItem] = {}
            old_resp: dict[int, set] = {}
            order = db.scalar(select(func.max(WorkItem.sort_order)).where(WorkItem.project_id == project.id)) or 0
            for t in P["tasks"]:
                ph = phase_of[_n(t["milestone"])]
                w = existing_tasks.get((ph.id, _n(t["title"])))
                if w is not None:
                    t["_existing"] = True
                    made[id(t)] = w
                    old_resp[id(t)] = set(db.scalars(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == w.id, WorkItemPerson.kind == "responsible")))
                    continue
                order += 1
                w = WorkItem(project_id=project.id, match_key="", sort_order=order, phase_id=ph.id, title=t["title"], kind="task", remarks=t["remarks"],
                             responsible_party=t["owner_type"], duration_days=t["duration"], location_label=t["location"], delivery_mode=t["mode"],
                             actual_start=t["a_start"], actual_finish=t["a_finish"], percent_complete=t["percent"], dependencies_text=t["dep_text"], product_id=_find(db, Product, t["product"]).id if t["product"] else None)
                _apply_status(db, w, t["status"])
                db.add(w)
                db.flush()
                made[id(t)] = w
            for t in P["tasks"]:
                if t.get("_parent"):
                    made[id(t)].parent_id = made[id(t["_parent"])].id
            # ---- dates: explicit ones are respected; the rest are calculated (duration, dependencies, project start), then moved onto working days
            preds: dict[int, list] = {}
            for d in P["deps"]:
                preds.setdefault(id(d["task"]), []).append(d)
            done: set[int] = set()
            calc = {"from_duration": 0, "after_predecessor": 0, "pushed": 0, "snapped": 0, "tasks_created": 0, "tasks_updated": 0, "dates_revised": 0}
            for t in P["tasks"]:
                if t.get("_existing"):  # an existing task keeps its dates for the maths below; the sheet's own dates are applied as approved date revisions
                    w = made[id(t)]
                    t["_s"], t["_f"] = (w.revised_start or w.planned_start), (w.revised_finish or w.planned_finish)
                    done.add(id(t))

            def schedule(t: dict, stack: tuple = ()) -> None:
                if id(t) in done:
                    return
                for d in preds.get(id(t), []):
                    schedule(d["pred"], stack + (id(t),))
                s, f, dur = t["start"], t["finish"], t["duration"]
                need = None
                for d in preds.get(id(t), []):
                    pf = d["pred"].get("_f")
                    if pf:
                        cand = wd.add_working_days(pf, d["lag"] + 1, cal_w) if d["lag"] >= 0 else pf + timedelta(days=d["lag"] + 1)
                        need = cand if need is None or cand > need else need
                if s is None and f is None and need is not None:
                    s = need
                    calc["after_predecessor"] += 1
                elif s is not None and need is not None and s < need:
                    shift = (need - s).days  # starts too early for its predecessor: pushed later, length kept
                    s = need
                    f = f + timedelta(days=shift) if f else f
                    calc["pushed"] += 1
                    result["warnings"].append(f"'{t['title']}' was moved to start {need.isoformat()} because it depends on a task that ends later.")
                if s is None and f is None and project.start_date and need is None:
                    s = project.start_date
                if s is not None and f is None and dur:
                    s = wd.next_working_day(s, cal_w) if not wd.is_working_day(s, cal_w) else s
                    f = wd.add_working_days(s, dur - 1, cal_w)
                    calc["from_duration"] += 1
                elif f is not None and s is None and dur:
                    s = wd.add_working_days(f, -(dur - 1), cal_w)
                    calc["from_duration"] += 1
                snapped, adj = _snap_dates(db, project, planned_start=s, planned_finish=f)
                calc["snapped"] += len(adj)
                t["_s"], t["_f"] = snapped["planned_start"], snapped["planned_finish"]
                done.add(id(t))
            for t in P["tasks"]:
                schedule(t)
            new_resp: dict[int, set] = {}
            for t in P["tasks"]:
                w = made[id(t)]
                if t.get("_existing"):
                    calc["tasks_updated"] += 1
                    if t["status"] and (t["status"] != (w.status_category or "not_started")):
                        _apply_status(db, w, t["status"])
                    for attr, key in (("remarks", "remarks"), ("responsible_party", "owner_type"), ("location_label", "location"), ("delivery_mode", "mode"), ("actual_start", "a_start"),
                                      ("actual_finish", "a_finish"), ("percent_complete", "percent"), ("duration_days", "duration")):
                        if t[key] is not None:
                            setattr(w, attr, t[key])
                    if t["product"]:
                        w.product_id = _find(db, Product, t["product"]).id
                    want = [("planned_start", _snap_dates(db, project, d=t["start"])[0]["d"]) if t["start"] else None, ("planned_finish", _snap_dates(db, project, d=t["finish"])[0]["d"]) if t["finish"] else None]
                    cur = {"planned_start": w.revised_start or w.planned_start, "planned_finish": w.revised_finish or w.planned_finish}
                    changes = [c for c in want if c and cur[c[0]] != c[1]]
                    if changes:
                        _move(db, user, project, w, changes, "Setup workbook update", True)
                        calc["dates_revised"] += len(changes)
                else:
                    calc["tasks_created"] += 1
                    w.planned_start, w.planned_finish = t["_s"], t["_f"]
                if t["responsible"]:
                    set_people(db, w, "responsible", [user_of(e).id for e in t["responsible"]])
                if t["notification"]:
                    set_people(db, w, "notification", [user_of(e).id for e in t["notification"]])
                new_resp[id(t)] = {user_of(e).id for e in t["responsible"]} - old_resp.get(id(t), set())
            db.flush()
            have_pairs = {(a, b) for a, b in db.execute(select(WorkItemDependency.predecessor_id, WorkItemDependency.successor_id).where(WorkItemDependency.project_id == project.id))}
            for d in P["deps"]:
                key = (made[id(d["pred"])].id, made[id(d["task"])].id)
                if key not in have_pairs:
                    have_pairs.add(key)
                    db.add(WorkItemDependency(project_id=project.id, predecessor_id=key[0], successor_id=key[1], lag_days=d["lag"]))
            # ---- detail grids under the tasks (lines already there are left alone)
            n_details = 0
            for t in P["tasks"]:
                if not t["details"]:
                    continue
                w = made[id(t)]
                sh = db.scalar(select(TaskDetailSheet).where(TaskDetailSheet.work_item_id == w.id))
                if sh is None:
                    sh = TaskDetailSheet(work_item_id=w.id, project_id=project.id, title="Details", columns=DETAIL_COLUMNS)
                    db.add(sh)
                    db.flush()
                have = {_n((r.data or {}).get("item")) for r in db.scalars(select(TaskDetailRow).where(TaskDetailRow.sheet_id == sh.id))}
                nxt = (db.scalar(select(func.max(TaskDetailRow.sort_order)).where(TaskDetailRow.sheet_id == sh.id)) or 0) + 1
                for d in t["details"]:
                    if _n(d["item"]) in have:
                        continue
                    data_row = {"item": d["item"], "who": str(user_of(d["who"]).id) if d["who"] else None, "planned": d["planned"].isoformat() if d["planned"] else None,
                                "actual": d["actual"].isoformat() if d["actual"] else None, "status": d["status"], "remarks": d["remarks"]}
                    db.add(TaskDetailRow(sheet_id=sh.id, sort_order=nxt, data={k: v for k, v in data_row.items() if v is not None}))
                    nxt += 1
                    n_details += 1
            # ---- free-form grids (a task that already has a grid keeps it)
            for gr in P["grids"]:
                w = made[id(gr["task"])]
                if db.scalar(select(TaskDetailSheet.id).where(TaskDetailSheet.work_item_id == w.id)) is not None:
                    result["warnings"].append(f"'{w.title}' already has a detail grid, so the sheet '{gr['sheet']}' was not added to it.")
                    continue
                sh = TaskDetailSheet(work_item_id=w.id, project_id=project.id, title=gr["title"], columns=gr["columns"])
                db.add(sh)
                db.flush()
                person_keys = [c["key"] for c in gr["columns"] if c["type"] == "person"]
                for i, d in enumerate(gr["rows"], 1):
                    row = dict(d)
                    for k in person_keys:
                        if row.get(k):
                            row[k] = str(user_of(row[k]).id)
                    db.add(TaskDetailRow(sheet_id=sh.id, sort_order=i, data=row))
                    n_details += 1
            # ---- risks, issues, decisions and assumptions (an item with the same kind and title is not added twice)
            have_reg = {(r.kind, _n(r.title)) for r in db.scalars(select(RegisterItem).where(RegisterItem.project_id == project.id))}
            n_reg = 0
            for it in P["register"]:
                if (it["kind"], _n(it["title"])) in have_reg:
                    continue
                db.add(RegisterItem(project_id=project.id, kind=it["kind"], title=it["title"], status=REGISTER_STATUS[it["kind"]], impact=it["impact"], likelihood=it["likelihood"],
                                    owner_user_id=user_of(it["owner"]).id if it["owner"] else None, due_date=it["due"], response=it["response"], work_item_id=made[id(it["task"])].id if it["task"] else None, created_by=user.id))
                n_reg += 1
            # ---- automation rules (matched by name; an existing rule is left as it is)
            from app.api.automation import _clean as clean_rule

            n_rules = 0
            have_rules = {_n(r.name) for r in db.scalars(select(AutomationRule).where(AutomationRule.project_id == project.id))}
            for ru in P["rules"]:
                if _n(ru["name"]) in have_rules:
                    continue
                cond = dict(ru["condition"])
                if ru["milestone"]:
                    cond["phase_id"] = str(phase_of[_n(ru["milestone"])].id)
                params = {"user_ids": [str(user_of(e).id) for e in ru["tell"]], "message": ru["message"] or ""} if ru["action"] == "notify" else {"title": ru["message"] or ru["name"]}
                cond, params = clean_rule(db, project.id, ru["trigger"], ru["action"], cond, params)
                db.add(AutomationRule(project_id=project.id, name=ru["name"], trigger=ru["trigger"], condition=cond, action=ru["action"], params=params, enabled=1 if ru["enabled"] else 0, created_by=user.id))
                n_rules += 1
            # ---- approvals: ask people to approve tasks (one open request per task and person)
            n_appr = 0
            for ap in P["approvals"]:
                w, approver = made[id(ap["task"])], user_of(ap["approver"])
                if approver.id == user.id:
                    result["warnings"].append(f"'{ap['task']['title']}': you cannot ask yourself for approval, so that request was skipped.")
                    continue
                if db.scalar(select(TaskApproval.id).where(TaskApproval.work_item_id == w.id, TaskApproval.approver_user_id == approver.id, TaskApproval.status == "pending")):
                    continue
                a = TaskApproval(project_id=project.id, work_item_id=w.id, requested_by=user.id, approver_user_id=approver.id, status="pending", request_note=ap["note"])
                db.add(a)
                db.flush()
                notify(db, approver, "approval", f"{user.full_name or user.email} asks you to approve: {w.title}", ap["note"] or "Please open the task and approve or reject it.", f"/projects/{project.id}?tab=Plan&task={w.id}", project.id, w.id)
                n_appr += 1
            calc_extra = {"detail_lines": n_details, "register_items": n_reg, "rules": n_rules, "approvals": n_appr}
            # ---- the project's own dates follow the plan when they are still blank
            starts = [t["_s"] for t in P["tasks"] if t.get("_s")]
            ends = [t["_f"] for t in P["tasks"] if t.get("_f")]
            if starts and project.start_date is None:
                project.start_date = min(starts)
                calc["project_start"] = min(starts).isoformat()
            if ends and project.target_go_live is None:
                project.target_go_live = max(ends)
                calc["project_go_live"] = max(ends).isoformat()
            # ---- one notice per person, not one per task (only for people newly given work)
            tell: dict[uuid.UUID, dict[str, list[str]]] = {}
            for t in P["tasks"]:
                for uid in new_resp.get(id(t), set()):
                    tell.setdefault(uid, {"r": [], "n": []})["r"].append(t["title"])
                if not t.get("_existing"):
                    for em in t["notification"]:
                        tell.setdefault(user_of(em).id, {"r": [], "n": []})["n"].append(t["title"])
            for uid, v in tell.items():
                if uid == user.id:
                    continue
                u = db.get(User, uid)
                if v["r"]:
                    notify(db, u, "assignment", f"{len(v['r'])} task{'s' if len(v['r']) != 1 else ''} assigned to you in {project.code}", f"{user.full_name} made you responsible for: " + ", ".join(v["r"][:6]) + (f" and {len(v['r']) - 6} more" if len(v["r"]) > 6 else "") + ".", "/my-tasks", project.id)
                if v["n"]:
                    notify(db, u, "assignment", f"You will follow {len(v['n'])} task{'s' if len(v['n']) != 1 else ''} in {project.code}", f"{user.full_name} added you as a notification user on: " + ", ".join(v["n"][:6]) + (f" and {len(v['n']) - 6} more" if len(v["n"]) > 6 else "") + ".", "/my-tasks", project.id)
            if pr["stage"] and (not update or pr["stage"] != project.current_stage):
                from app.api.governance import set_stage

                set_stage(db, user, project, pr["stage"], "Set by the setup workbook")
            write_audit(db, user, "update" if update else "create", "project", project.id, after={"code": project.code, "source": "setup_workbook", "tasks": len(P["tasks"]), "users_created": len(result["credentials"])})
            out["mode"] = "updated" if update else "created"
            out["project"] = {"id": str(project.id), "code": project.code, "name": project.name}
            out["calculated"] = {**calc, **calc_extra}
            out["tasks"] = len(P["tasks"])
        db.commit()
        result.update(out)
    except Exception:
        db.rollback()
        raise
    if result.get("project"):
        from app.api.summary import setup_health

        h = setup_health(uuid.UUID(result["project"]["id"]), db, user)
        result["setup_health"] = {"done": h["done"], "total": h["total"], "missing": [c["label"] for c in h["checks"] if not c["ok"]]}
    return result


def person_email(P: dict, db: Session, text: str) -> str:
    t = _s(text)
    if "@" in t:
        return t.lower()
    for d in P["users"]:
        if _n(d["name"]) == _n(t):
            return d["email"]
    return db.scalars(select(User).where(func.lower(User.full_name) == t.lower())).first().email


# ------------------------------------------------------------------------------------------------ the template
def tracker_template_xlsx() -> bytes:
    """The one template people download: the tracker layout (a master sheet of events over Planned/Actual dates per product, plus the Blue Printing Signoff, Gap Tracker, E2E, UAT, Reports and Integration tabs) with a few sample rows."""
    from pathlib import Path

    return (Path(__file__).parent / "WFX_Tracker_Template.xlsx").read_bytes()


def template_xlsx() -> bytes:
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    wb = openpyxl.load_workbook(io.BytesIO(masters.template_xlsx()))
    if "Read me" in wb.sheetnames:
        wb.remove(wb["Read me"])
    head = PatternFill("solid", fgColor="231C4F")
    ex = {
        "Users": [["Nishant Sharma", "nishant@example.com", "internal", "project_manager", "PM", "+919876543210", ""], ["Vaibhav Rao", "vaibhav@example.com", "internal", "team_member", "Developer", "", ""]],
        "Team": [["Delivery team", "Manager", "nishant@example.com", ""], ["Delivery team", "Team", "vaibhav@example.com", "nishant@example.com"]],
        "Calendar": [["India working week", "Sat, Sun", date(2026, 8, 15), "Independence Day", ""], ["India working week", "", date(2026, 10, 2), "Gandhi Jayanti", ""]],
        "Project": [["", "Aurora ERP rollout", "AURORA", "nishant@example.com", "Delivery team", "India working week", "ERP", "", "", date(2026, 2, 2), "", 2, "pm_applies", "ACTIVE", "ERP rollout for Aurora", "Requirement gathering", ""]],
        "Milestones": [["Business blueprint"], ["Build"], ["UAT and go-live"]],
        "Tasks": [["Business blueprint", "Collect requirements", "", "nishant@example.com", "vaibhav@example.com", "WFX", "", "", "", 10, "in_progress", "", "Head office", "Onsite", "", "", 30, ""],
                  ["Business blueprint", "Sign off blueprint", "", "nishant@example.com", "", "Customer", "", "", "", 3, "not_started", "Needs the customer", "", "Remote", "", "", "", "Collect requirements"],
                  ["Build", "Configure masters", "", "vaibhav@example.com", "nishant@example.com", "WFX", "", "", "", 15, "not_started", "", "", "Remote", "", "", "", "Sign off blueprint"],
                  ["Build", "Load opening balances", "Configure masters", "vaibhav@example.com", "", "WFX", "", "", "", 5, "not_started", "", "", "", "", "", "", ""],
                  ["UAT and go-live", "User acceptance testing", "", "nishant@example.com", "", "Customer", "", "", "", 10, "not_started", "", "", "", "", "", "", "Configure masters +2"]],
        "Details": [["Collect requirements", "Finance requirements", "vaibhav@example.com", date(2026, 2, 6), "", "In progress", ""], ["Collect requirements", "Warehouse requirements", "vaibhav@example.com", date(2026, 2, 10), "", "Open", ""]],
        "Rules": [["Tell me when work is blocked", "status changed", "blocked", "", "", "notify", "nishant@example.com", "A task was blocked", "yes"], ["Date slips", "finish moved later", "", 3, "", "flag risk", "", "Schedule slipped", "yes"]],
        "Approvals": [["Sign off blueprint", "nishant@example.com", "Please confirm the blueprint is complete"]],
        "Register": [["risk", "Customer sign-off may slip past UAT start", "nishant@example.com", "high", "medium", date(2026, 3, 1), "Agree a sign-off date at kickoff", "Sign off blueprint"], ["decision", "Use the standard chart of accounts", "nishant@example.com", "", "", "", "", ""]],
        "Dependencies": [["Sign off blueprint", "Collect requirements", 0], ["Configure masters", "Sign off blueprint", 0], ["User acceptance testing", "Configure masters", 2]],
    }
    for name, cols in SHEETS.items():
        ws = wb.create_sheet(name)
        ws.append(cols)
        for r in ex[name]:
            ws.append(r)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = head
            c.alignment = Alignment(vertical="center")
        ws.freeze_panes = "A2"
        for i, col in enumerate(cols, 1):
            ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = max(14, min(36, len(col) + 8))

    def dv(sheet: str, col: int, options: list[str]) -> None:
        v = DataValidation(type="list", formula1='"' + ",".join(options) + '"', allow_blank=True)
        wb[sheet].add_data_validation(v)
        v.add(f"{openpyxl.utils.get_column_letter(col)}2:{openpyxl.utils.get_column_letter(col)}500")
    dv("Users", 3, list(ACCOUNT_TYPES))
    dv("Tasks", 6, list(OWNER_TYPES))
    dv("Tasks", 11, list(STATUSES))
    dv("Rules", 2, list(TRIGGER_WORDS))
    dv("Rules", 6, ["notify", "flag risk"])
    dv("Project", 13, ["pm_applies", "always_request"])
    dv("Project", 14, list(PROJECT_STATUS))
    tg = wb.create_sheet(teggra_template.SHEET)  # the Teggra layout, optional: use it instead of, or together with, the Tasks sheet
    tg.append(["Teggra plan layout (optional). A row with only a Phase is a milestone heading; every other row is a task. Dependencies that name another task become real dependencies."])
    tg.append(teggra_template.HEADINGS)
    tg.append(["Go-live", "", "", "", "", "", "", "", "", "", "", "", "", "", ""])
    tg.append(["Go-live", "Cut-over rehearsal", "WFX", "Head office", date(2026, 9, 1), date(2026, 9, 3), 3, "-", "-", "Onsite", "Not Started", "User acceptance testing", "", "Vaibhav Rao", "Dry run of the cut-over"])
    for c in tg[2]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = head
    note = wb.create_sheet("Read me", 0)
    for line in [
        "WFX setup workbook: masters, people, team, calendar, project, milestones, tasks and dependencies in one file.",
        "",
        "1. Delete any sheet you do not need. Every sheet is optional, but a Tasks sheet needs a Project sheet, and Project needs a customer.",
        "2. Refer to people by e-mail (best) or full name; to tasks by their exact name; to masters by code or name.",
        "2b. The Teggra layout (sheet 'Detailed Project Plan-A') is read as it is and combined with the fresh Tasks sheet, so an existing Teggra plan can be imported unchanged.",
        "   Its Resource Name is matched to users; names that are not users are kept in the remarks. Dependencies text that names tasks becomes real dependencies.",
        "2c. Tasks can say Depends on: Task name (or 'Task name +2' for 2 days of lag; separate several with ;). Details adds the lines of a task's detail grid; Register adds risks, issues, decisions and assumptions.",
        "3. Dates: give a Start and Finish, or a Start and a Duration in working days, or just a Duration and let dependencies decide when it starts.",
        "   Dates always move off weekends and holidays of the project's calendar. A task that would start before its predecessor ends is pushed later.",
        "4. Responsible people get a notice (one per person, not per task). Notification users are told when the task changes.",
        "5. New users get a random password shown once after the import; they must change it at first sign-in.",
        "5b. Rules (automation) and Approvals (asks people to approve tasks) are optional sheets. If the Project Code already exists, the file UPDATES that project instead of creating a new one.",
        "6. Upload under Smart Import > Full setup. The preview checks everything and writes nothing. Create does it all in one go, or nothing.",
        "7. Dashboards, the project summary, reports and My Tasks fill in by themselves from the data.",
    ]:
        note.append([line])
    note.column_dimensions["A"].width = 130
    note["A1"].font = Font(bold=True, size=13)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
