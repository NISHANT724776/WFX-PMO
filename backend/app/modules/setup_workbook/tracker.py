"""Turns a tracker-style workbook into a Setup workbook (the 'Full setup' import), reading the names and structure from the file itself.

The shape it understands (the Tegra Tracker is one example):
  * A MASTER sheet: row 1 names the products over merged cells (PLM, ERP, ...); row 2 has Events, Responsibility, SPOC and then a Planned/Actual pair per product;
    one EVENT per row after that. The first cell of row 1 may read "<Customer> Project Tracker".
  * Any number of other tabs, each a table with a heading row (found in the first rows): every one becomes a detail grid under the task it belongs to.
  * A hidden tab is ignored.

What it produces: customer, products, departments, people (from SPOC / Responsibility columns), one team, one project, milestones, one task per event with a
sub-task per product, and a 'Grid - ...' sheet per other tab. E-mail addresses are placeholders to replace before importing.
"""
import io
import re
from collections import OrderedDict
from datetime import date, datetime

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

from app.api.task_details import MILESTONES, SHEET_FOR

NAVY = PatternFill("solid", fgColor="231C4F")
YELLOW = PatternFill("solid", fgColor="FFF2B3")
KNOWN_PRODUCTS = {"plm": "PLM", "erp": "ERP", "plan": "PLAN", "wms": "WMS", "mes": "MES", "finance + actual costing": "FINANCE", "finance": "FINANCE", "crm": "CRM", "hrms": "HRMS"}
EMAIL_DOMAIN = "replace-me.example"
PERSON_COLUMNS = ("Responsibility", "SPOC", "Owner", "Assignee")
ACTION_WORDS = {"submission", "sign", "off", "sign-off", "signoff", "creation", "review", "execution", "readiness", "development", "qa", "deployment", "deployement", "acceptance", "receipt",
                "mapping", "identification", "workshops", "sessions", "build", "rehearsal", "approval"}


class TrackerError(Exception):
    pass


def clean(v):
    if isinstance(v, str):
        return re.sub(r"\s+", " ", v.replace("�", "-")).strip()
    return v


def n(v) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip().lower()


def slug(text: str, width: int = 12) -> str:
    return (re.sub(r"[^A-Z0-9]+", "-", str(text).upper()).strip("-") or "X")[:width].strip("-") or "X"


def header_row(rows, min_cells=3):
    return next((i for i, r in enumerate(rows[:8]) if sum(1 for c in r if c not in (None, "")) >= min_cells), 0)


def style(ws):
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = NAVY
        c.alignment = Alignment(vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"
    for i, col in enumerate(ws.columns, 1):
        w = max((len(str(c.value)) for c in col[:60] if c.value is not None), default=8)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = min(max(w + 2, 10), 46)


def find_master(wb):
    """The sheet whose first row names product groups over a Planned/Actual layout; failing that, one called Master, failing that the first visible one."""
    visible = [ws for ws in wb.worksheets if ws.sheet_state == "visible"]
    for ws in visible:
        rows = list(ws.iter_rows(min_row=1, max_row=2, values_only=True))
        if len(rows) == 2 and sum(1 for c in rows[1] if "planned" in n(c)) >= 2:
            return ws
    return next((ws for ws in visible if "master" in n(ws.title)), visible[0] if visible else None)


def milestone_of(event: str) -> str:
    e = n(event)
    for prefix, name in MILESTONES:  # the milestone names the Tegra tracker used, when the event starts like one of them
        if e.startswith(prefix):
            return name
    if " - " in event:
        return event.split(" - ")[0].strip()
    words = event.split()
    while len(words) > 1 and n(words[-1]) in ACTION_WORDS:  # "Requirements Sign off" and "Requirements Submission" belong together
        words.pop()
    return " ".join(words).strip() or "Plan"


def convert_workbook(wb) -> tuple[openpyxl.Workbook, dict]:
    master = find_master(wb)
    if master is None:
        raise TrackerError("No visible sheet found.")
    rows = list(master.iter_rows(values_only=True))
    if len(rows) < 3:
        raise TrackerError(f"The master sheet '{master.title}' needs a product row, a heading row and at least one event.")
    title_cell = clean(rows[0][0]) or ""
    customer = re.sub(r"\s*(project\s+)?tracker\s*$", "", str(title_cell), flags=re.I).strip() or "Customer"
    cust_code = slug(customer, 10)

    # products: the group names over the Planned/Actual pairs
    heads = [clean(c) or "" for c in rows[1]]
    planned_cols = [j for j, h in enumerate(heads) if "planned" in n(h)]
    groups = []
    for j in planned_cols:
        name = next((clean(rows[0][k]) for k in range(j, max(j - 3, -1), -1) if rows[0][k] not in (None, "")), None)
        if name:
            groups.append((j, name))
    if not groups:
        raise TrackerError("No Planned / Actual columns found under a product heading.")
    products: "OrderedDict[str, str]" = OrderedDict()
    for _, name in groups:
        code = KNOWN_PRODUCTS.get(n(name)) or slug(name.split(" ")[0], 10)
        base, k = code, 2
        while code in products and products[code] != name:
            code, k = f"{base}{k}", k + 1
        products[code] = name
    code_of = {name: code for code, name in products.items()}
    ev_col = next((j for j, h in enumerate(heads) if n(h) in ("events", "event")), 0)
    party_col = next((j for j, h in enumerate(heads) if n(h) == "responsibility"), None)
    spoc_col = next((j for j, h in enumerate(heads) if n(h) in ("spoc", "owner", "assignee")), None)

    # people, in order of first appearance; those answering for the customer's side are customer accounts
    people: "OrderedDict[str, dict]" = OrderedDict()

    def see(text, customer_side=False):
        got = []
        for part in re.split(r"[+,&/]|\band\b", str(text or "")):
            nm = clean(part)
            if not nm or n(nm) in ("-", "wfx", n(customer), "joint", "tbd"):
                continue
            key = n(nm).split(" ")[0]
            if key not in people:
                people[key] = {"name": nm, "customer": customer_side}
            elif customer_side:
                people[key]["customer"] = True
            got.append(key)
        return got

    events = []
    for r in rows[2:]:
        if ev_col >= len(r) or not r[ev_col] or not str(r[ev_col]).strip():
            continue
        title = clean(r[ev_col])
        party = clean(r[party_col]) if party_col is not None and party_col < len(r) else ""
        cust_side = n(party) == n(customer)
        spoc = see(r[spoc_col] if spoc_col is not None and spoc_col < len(r) else "", cust_side)
        per = []
        for j, pname in groups:
            planned = r[j] if j < len(r) and isinstance(r[j], (datetime, date)) else None
            actual = r[j + 1] if j + 1 < len(r) and isinstance(r[j + 1], (datetime, date)) else None
            if planned:
                per.append((code_of[pname], planned.date() if isinstance(planned, datetime) else planned, (actual.date() if isinstance(actual, datetime) else actual) if actual else None))
        events.append({"title": title, "party": party or "", "spoc": spoc, "per": per, "milestone": milestone_of(title)})
    if not events:
        raise TrackerError("No events found on the master sheet.")

    # the other visible tabs
    others = []
    depts: "OrderedDict[str, str]" = OrderedDict()
    for ws in wb.worksheets:
        if ws is master or ws.sheet_state != "visible":
            continue
        src_rows = list(ws.iter_rows(values_only=True))
        if len(src_rows) < 2:
            continue
        hi = header_row(src_rows)
        hd = [clean(c) or "" for c in src_rows[hi]]
        others.append((ws.title, src_rows, hi, hd))
        for col in ("Team", "Department/Team", "Department"):
            if col in hd:
                for r in src_rows[hi + 1:]:
                    v = clean(r[hd.index(col)]) if hd.index(col) < len(r) else None
                    if v and v != "-":
                        depts.setdefault(n(v), v)
        for col in PERSON_COLUMNS:
            if col in hd:
                for r in src_rows[hi + 1:]:
                    if hd.index(col) < len(r):
                        see(r[hd.index(col)])
    pm_key = next((k for k, p in people.items() if not p["customer"]), None)

    def email_of(key: str) -> str:
        return f"{key}@{EMAIL_DOMAIN}"

    def person_email(text):
        for part in re.split(r"[+,&/]|\band\b", str(text or "")):
            key = n(part).split(" ")[0] if n(part) else ""
            if key in people:
                return email_of(key)
        return None

    taken: set[str] = set()  # a task holds one grid, so each tab gets its own task

    def task_for(tab: str) -> str | None:
        key = next((ev for pre, ev in SHEET_FOR if n(tab).startswith(pre)), None)
        free = [e for e in events if e["title"] not in taken]
        hit = next((e["title"] for e in free if key and n(e["title"]).startswith(key)), None)
        if hit is None and free:
            words = set(re.findall(r"[a-z0-9]+", n(tab)))
            best = max(free, key=lambda e: len(words & set(re.findall(r"[a-z0-9]+", n(e["title"])))))
            hit = best["title"] if words & set(re.findall(r"[a-z0-9]+", n(best["title"]))) else free[0]["title"]
        if hit:
            taken.add(hit)
        return hit

    out = openpyxl.Workbook()
    out.remove(out.active)
    rep: dict = {"customer": customer, "master": master.title, "tabs": len(wb.sheetnames), "events": len(events), "tasks": 0, "grids": {}, "users": len(people), "departments": len(depts), "products": len(products)}

    ws = out.create_sheet("Customers")
    ws.append(["Code", "Name", "Country", "Contact name", "Contact email", "Active"])
    ws.append([cust_code, customer, "", "", f"needs-email+{cust_code.lower()}@{cust_code.lower()}.example", "Yes"])
    style(ws)
    ws = out.create_sheet("Products")
    ws.append(["Code", "Name", "Description", "Active"])
    for code, name in products.items():
        ws.append([code, name, "", "Yes"])
    style(ws)
    ws = out.create_sheet("Departments")
    ws.append(["Code", "Name", "Active"])
    used = set()
    for name in depts.values():
        code = slug(name, 20)
        base, k = code, 2
        while code in used:
            code, k = f"{base[:17]}-{k}", k + 1
        used.add(code)
        ws.append([code, name, "Yes"])
    if depts:
        style(ws)
    else:
        out.remove(ws)

    ws = out.create_sheet("Users")
    ws.append(["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"])
    for key, p in people.items():
        cust_side = p["customer"]
        ws.append([p["name"], email_of(key), "customer" if cust_side else "internal", "customer_user" if cust_side else ("project_manager" if key == pm_key else "team_member"),
                   "Customer contact" if cust_side else ("PM" if key == pm_key else ""), "", cust_code if cust_side else ""])
        ws.cell(ws.max_row, 2).fill = YELLOW  # placeholder: replace before the import
    style(ws)
    internal = [k for k, p in people.items() if not p["customer"]]
    team_name = f"{customer} delivery team"
    if internal:
        ws = out.create_sheet("Team")
        ws.append(["Team", "Level", "Person", "Reports to"])
        ws.append([team_name, "Manager", email_of(pm_key), ""])
        for key in internal:
            if key != pm_key:
                ws.append([team_name, "Team", email_of(key), email_of(pm_key)])
        style(ws)

    ws = out.create_sheet("Project")
    ws.append(["Code", "Name", "Customer", "Owner", "Team", "Calendar", "Products", "Sites", "Departments", "Start", "Go-live", "Grace days", "Date rule", "Status", "Description", "Stage", "Primary site"])
    ws.append([f"{cust_code}-FULL", f"{customer} implementation (from the tracker)", cust_code, email_of(pm_key) if pm_key else "", team_name if internal else "", "", ", ".join(products), "", "", "", "", 0,
               "pm_applies", "ACTIVE", f"Built from the tracker workbook '{master.title}': events, per-product dates and every other tab as a detail grid.", events[0]["milestone"], ""])
    style(ws)
    ws = out.create_sheet("Milestones")
    ws.append(["Milestone"])
    for m in OrderedDict.fromkeys(e["milestone"] for e in events):
        ws.append([m])
    style(ws)
    ws = out.create_sheet("Tasks")
    ws.append(["Milestone", "Task", "Parent task", "Responsible", "Notification users", "Owner type", "Product", "Start", "Finish", "Duration (days)", "Status", "Remarks", "Location", "Mode",
               "Actual start", "Actual finish", "Percent done", "Depends on"])
    for e in events:
        resp = ", ".join(email_of(k) for k in e["spoc"])
        owner_type = "Customer" if n(e["party"]) == n(customer) else ("WFX" if n(e["party"]) == "wfx" else "")
        per = e["per"]
        dates = [d for _, d, _ in per]
        done = [a for _, _, a in per if a]
        status = "done" if per and len(done) == len(per) else ("in_progress" if done else "not_started")
        ws.append([e["milestone"], e["title"], "", resp, "", owner_type, "", min(dates) if dates else None, max(dates) if dates else None, None, status,
                   "Rolled up from the per-product dates below." if per else "", "", "", None, max(done) if per and len(done) == len(per) else None, round(100 * len(done) / len(per)) if per else None, ""])
        rep["tasks"] += 1
        for code, planned, actual in per:
            ws.append([e["milestone"], f"{e['title']} - {code}", e["title"], resp, "", owner_type, code, planned, planned, None, "done" if actual else "not_started", "", "", "", None, actual, 100 if actual else 0, ""])
            rep["tasks"] += 1
    style(ws)

    used_names = set()
    for tab, src_rows, hi, hd in others:
        keep = [j for j, h in enumerate(hd) if h]
        if len(keep) < 2:
            continue
        name = f"Grid - {tab}"[:31]
        base, k = name, 2
        while name in used_names:
            name, k = f"{base[:28]} {k}", k + 1
        used_names.add(name)
        task = task_for(tab)
        if task is None:
            rep.setdefault("skipped", []).append(tab)
            continue
        g = out.create_sheet(name)
        g.append(["Task", *[hd[j] for j in keep]])
        fill_down: dict[int, object] = {}
        merged_first = tab.lower().startswith("reports")  # merged folder cells: fill down
        count = 0
        for r in src_rows[hi + 1:]:
            vals = []
            for pos, j in enumerate(keep):
                v = r[j] if j < len(r) else None
                if merged_first and pos == 0:
                    v = v if v not in (None, "") else fill_down.get(j)
                    fill_down[j] = v
                vals.append(clean(v))
            if not any(v not in (None, "") for v in vals):
                continue
            for pos, j in enumerate(keep):
                if hd[j] in PERSON_COLUMNS:
                    em = person_email(vals[pos])
                    if em:
                        vals[pos] = em
            g.append([task, *vals])
            count += 1
        style(g)
        rep["grids"][name] = count

    note = out.create_sheet("Read me", 0)
    for ln in [
        f"{customer} tracker -> WFX Setup workbook. Upload under Smart Import > Full setup: check the file, then Create everything.",
        "",
        f"Source: {rep['tabs']} tabs, master sheet '{master.title}'. Result: customer {customer}, {len(products)} products, {len(depts)} departments, {len(people)} people, 1 team, 1 project,",
        f"{len(OrderedDict.fromkeys(e['milestone'] for e in events))} milestones, {rep['tasks']} tasks ({len(events)} events + a sub-task per product) and {len(rep['grids'])} detail grids ({sum(rep['grids'].values())} rows).",
        "",
        "BEFORE YOU IMPORT",
        f"1. Users sheet, E-mail column (yellow): the addresses are placeholders ({EMAIL_DOMAIN}). Replace them with the real ones, or notices cannot be delivered.",
        "2. Customers sheet: the contact e-mail is a placeholder; the project Summary reminds you to set the real one.",
        f"3. Roles are guesses: {people[pm_key]['name'] if pm_key else 'nobody'} (first internal person on the master sheet) is the project manager and owner; people answering for {customer} are customer accounts.",
        "",
        "HOW IT MAPS",
        "Master sheet: each EVENT row is a task, grouped into milestones by its name. Each product's (Planned, Actual) pair is a sub-task with that product, its planned date and status.",
        "   The event's start and finish are the earliest and latest product dates; percent done is the share of products with an actual date.",
        "   Responsibility = the customer -> owner type Customer; WFX -> WFX. SPOC -> Responsible (every name in 'A + B' is assigned).",
        "Every other visible tab: a detail grid ('Grid - ...') under the task whose name or purpose it matches; every column is kept and its type recognised from the values.",
        "Hidden tabs are ignored. Dates on a weekend or holiday move to the next working day. No dependencies are created (a tracker does not state any).",
        "Importing the same file again UPDATES the project instead of duplicating it.",
    ]:
        note.append([ln])
    note.column_dimensions["A"].width = 150
    note["A1"].font = Font(bold=True, size=13)
    return out, rep


def convert_bytes(data: bytes) -> tuple[bytes, dict]:
    try:
        wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    except Exception as e:  # noqa: BLE001
        raise TrackerError("That file could not be read as an Excel workbook.") from e
    out, rep = convert_workbook(wb)
    buf = io.BytesIO()
    out.save(buf)
    return buf.getvalue(), rep


def convert_file(src: str, dst: str) -> dict:
    data, rep = convert_bytes(open(src, "rb").read())
    open(dst, "wb").write(data)
    return rep
