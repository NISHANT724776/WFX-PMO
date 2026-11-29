"""Turns the Tegra Tracker workbook into a Setup workbook (the 'Full setup' import) so that one upload creates the masters, the people, the team,
the project, its milestones and tasks (one per event, with a sub-task per product), and every other tab as a detail grid under the task it belongs to.

    python -m scripts.tegra_to_setup "C:/path/Tegra Tracker (3).xlsx" "docs/WFX_Tegra_Setup_Workbook.xlsx"

The tracker's tabs map like this:
  Master Sheet          -> Milestones + Tasks: each EVENT row is a task (grouped into milestones by its name); each product column pair (Planned, Actual) is a sub-task
                           with that product, its date, and its status. The event's own dates and progress are rolled up from its products.
  Blue Printing Signoff -> Grid under 'Business Blueprint Sign off'
  Gap Tracker           -> Grid under 'Gap Tracker - Proto & Specs Creation'
  E2E                   -> Grid under 'End to End Workflow Business Wise'
  UAT Accecptence ...   -> Grid under 'UAT Accecptence Criteria Receipt'
  Reports + Prints      -> Grid under 'Reports + Prints Consolidation & Standardization' (merged Folder cells filled down)
  Integration           -> Grid under 'Integration Touch Points Identification'
  Lists (hidden)        -> not imported: it only feeds the tracker's own drop-downs
  Names in SPOC / Responsibility columns -> Users (e-mails are PLACEHOLDERS to replace) and one Team
"""
import re
import sys
from collections import OrderedDict
from datetime import date, datetime

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

from app.api.task_details import MILESTONES, SHEET_FOR

NAVY = PatternFill("solid", fgColor="231C4F")
YELLOW = PatternFill("solid", fgColor="FFF2B3")
PRODUCTS = {"plm": ("PLM", "PLM"), "erp": ("ERP", "ERP"), "plan": ("PLAN", "PLAN - Production Planning"), "wms": ("WMS", "WMS"), "mes": ("MES", "MES"),
            "finance + actual costing": ("FINANCE", "Finance + Actual Costing")}
PEOPLE = OrderedDict([("ankit", ("Ankit B", "project_manager", "PM", "internal")), ("mayank", ("Mayank", "team_member", "", "internal")), ("rajanikant", ("Rajanikant", "team_member", "", "internal")),
                      ("savya", ("Savya", "team_member", "", "internal")), ("sammy", ("Sammy", "team_member", "", "internal")), ("darwin", ("Darwin", "customer_user", "Customer contact", "customer"))])
EMAIL_DOMAIN = "replace-me.example"


def clean(v):
    if isinstance(v, str):
        return re.sub(r"\s+", " ", v.replace("\ufffd", "-")).strip()
    return v


def n(v) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip().lower()


def email_of(key: str) -> str:
    return f"{key}@{EMAIL_DOMAIN}"


def people_in(text) -> list[str]:
    """'Rajanikant + Mayank' -> ['rajanikant', 'mayank'] (first names, matched case-insensitively)."""
    out = []
    for part in re.split(r"[+,&/]|\band\b", str(text or "")):
        w = n(part).split(" ")[0] if n(part) else ""
        if w in PEOPLE and w not in out:
            out.append(w)
    return out


def milestone_of(event: str) -> str:
    e = n(event)
    for prefix, name in MILESTONES:
        if e.startswith(prefix):
            return name
    return "Other"


def header_row(rows, min_cells=3):
    return next((i for i, r in enumerate(rows[:8]) if sum(1 for c in r if c not in (None, "")) >= min_cells), 0)


def style(ws, widths=None):
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = NAVY
        c.alignment = Alignment(vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"
    for i, col in enumerate(ws.columns, 1):
        w = max((len(str(c.value)) for c in col[:60] if c.value is not None), default=8)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = min(max(w + 2, 10), 46)


def convert(src: str, dst: str) -> dict:
    wb = openpyxl.load_workbook(src, data_only=True)
    out = openpyxl.Workbook()
    out.remove(out.active)
    rep: dict = {"tabs": len(wb.sheetnames), "events": 0, "tasks": 0, "grids": {}, "users": len(PEOPLE), "departments": 0}

    # ------------------------------------------------------------------ Master Sheet -> events and per-product sub-tasks
    ms = wb["Master Sheet"]
    rows = list(ms.iter_rows(values_only=True))
    groups = [(j, clean(c)) for j, c in enumerate(rows[0]) if c not in (None, "") and j >= 3]
    hi = 1
    events = []
    for r in rows[hi + 1:]:
        if not r[0] or not str(r[0]).strip():
            continue
        title = clean(r[0])
        per = []
        for j, pname in groups:
            code = PRODUCTS.get(n(pname), (None,))[0]
            planned = r[j] if isinstance(r[j], (datetime, date)) else None
            actual = r[j + 1] if j + 1 < len(r) and isinstance(r[j + 1], (datetime, date)) else None
            if code and planned:
                per.append((code, planned.date() if isinstance(planned, datetime) else planned, (actual.date() if isinstance(actual, datetime) else actual) if actual else None))
        events.append({"title": title, "party": clean(r[1]) or "", "spoc": people_in(r[2]), "per": per, "milestone": milestone_of(title)})
    rep["events"] = len(events)

    ws = out.create_sheet("Customers")
    ws.append(["Code", "Name", "Country", "Contact name", "Contact email", "Active"])
    ws.append(["TEGRA", "Tegra", "", "", "needs-email+tegra@tegra.example", "Yes"])
    style(ws)
    ws = out.create_sheet("Products")
    ws.append(["Code", "Name", "Description", "Active"])
    for code, name in PRODUCTS.values():
        ws.append([code, name, "", "Yes"])
    style(ws)

    # departments: the teams named on the Gap Tracker, the sign-off sheet and the UAT roles
    depts: "OrderedDict[str, str]" = OrderedDict()

    def add_dept(name):
        name = clean(name)
        if name and name != "-":
            depts.setdefault(n(name), name)
    gt = list(wb["Gap Tracker"].iter_rows(values_only=True))
    ghi = header_row(gt)
    gh = [clean(c) or "" for c in gt[ghi]]
    for r in gt[ghi + 1:]:
        add_dept(r[gh.index("Team")] if "Team" in gh else None)
    bs = list(wb["Blue Printing Signoff"].iter_rows(values_only=True))
    bhi = header_row(bs)
    for r in bs[bhi + 1:]:
        add_dept(r[0])
    ws = out.create_sheet("Departments")
    ws.append(["Code", "Name", "Active"])
    seen_codes = set()
    for name in depts.values():
        code = re.sub(r"[^A-Z0-9]+", "-", name.upper()).strip("-")[:20]
        base, k = code, 2
        while code in seen_codes:
            code, k = f"{base[:17]}-{k}", k + 1
        seen_codes.add(code)
        ws.append([code, name, "Yes"])
    style(ws)
    rep["departments"] = len(depts)

    # ------------------------------------------------------------------ people and team
    ws = out.create_sheet("Users")
    ws.append(["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"])
    for key, (name, role, desig, acct) in PEOPLE.items():
        ws.append([name, email_of(key), acct, role, desig, "", "TEGRA" if acct == "customer" else ""])
        ws.cell(ws.max_row, 2).fill = YELLOW  # placeholder: replace before the import
    style(ws)
    ws = out.create_sheet("Team")
    ws.append(["Team", "Level", "Person", "Reports to"])
    ws.append(["Tegra delivery team", "Manager", email_of("ankit"), ""])
    for key in ("mayank", "rajanikant", "savya", "sammy"):
        ws.append(["Tegra delivery team", "Team", email_of(key), email_of("ankit")])
    style(ws)

    # ------------------------------------------------------------------ project, milestones, tasks
    ws = out.create_sheet("Project")
    ws.append(["Code", "Name", "Customer", "Owner", "Team", "Calendar", "Products", "Sites", "Departments", "Start", "Go-live", "Grace days", "Date rule", "Status", "Description", "Stage", "Primary site"])
    ws.append(["TEGRA-FULL", "WFX ERP + MES + Finance Implementation (Tegra tracker)", "TEGRA", email_of("ankit"), "Tegra delivery team", "", ", ".join(c for c, _ in PRODUCTS.values()), "",
               "", "", "", 0, "pm_applies", "ACTIVE", "Built from the Tegra Tracker workbook: events, per-product dates and every tracker tab as a detail grid.", "Business Blueprint", ""])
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
        owner_type = "Customer" if n(e["party"]) == "tegra" else ("WFX" if n(e["party"]) == "wfx" else "")
        per = e["per"]
        dates = [d for _, d, _ in per]
        done = [a for _, _, a in per if a]
        status = "done" if per and len(done) == len(per) else ("in_progress" if done else "not_started")
        pct = round(100 * len(done) / len(per)) if per else None
        ws.append([e["milestone"], e["title"], "", resp, "", owner_type, "", min(dates) if dates else None, max(dates) if dates else None, None, status,
                   "Rolled up from the per-product dates below." if per else "", "", "", None, max(done) if per and len(done) == len(per) else None, pct, ""])
        rep["tasks"] += 1
        for code, planned, actual in per:
            ws.append([e["milestone"], f"{e['title']} - {code}", e["title"], resp, "", owner_type, code, planned, planned, None, "done" if actual else "not_started", "", "", "", None, actual, 100 if actual else 0, ""])
            rep["tasks"] += 1
    style(ws)

    # ------------------------------------------------------------------ every other tab -> a grid under its task
    def task_for(tab: str) -> str:
        key = next((ev for pre, ev in SHEET_FOR if n(tab).startswith(pre)), None)
        hit = next((e["title"] for e in events if key and n(e["title"]).startswith(key)), None)
        return hit or events[0]["title"]

    plan = [("Blue Printing Signoff", "Grid - Blueprint signoff"), ("Gap Tracker", "Grid - Gap Tracker"), ("E2E", "Grid - E2E workflows"), ("UAT Accecptence Criteria", "Grid - UAT criteria"),
            ("Reports + Prints", "Grid - Reports and prints"), ("Integration", "Grid - Integration")]
    for tab, name in plan:
        src_rows = list(wb[tab].iter_rows(values_only=True))
        hi = header_row(src_rows)
        heads = [clean(c) or "" for c in src_rows[hi]]
        keep = [j for j, h in enumerate(heads) if h]
        task = task_for(tab)
        g = out.create_sheet(name[:31])
        g.append(["Task", *[heads[j] for j in keep]])
        fill_down: dict[int, object] = {}
        count = 0
        for r in src_rows[hi + 1:]:
            vals = []
            for j in keep:
                v = r[j] if j < len(r) else None
                if tab == "Reports + Prints" and j == 0:
                    v = v if v not in (None, "") else fill_down.get(j)
                    fill_down[j] = v
                vals.append(clean(v))
            if not any(v not in (None, "") for v in vals):
                continue
            if heads[keep[0]] in ("Responsibility",) or any(h in ("Responsibility", "SPOC") for h in (heads[j] for j in keep)):
                for pos, j in enumerate(keep):
                    if heads[j] in ("Responsibility", "SPOC"):
                        ppl = people_in(vals[pos])
                        if ppl:
                            vals[pos] = email_of(ppl[0])
            g.append([task, *vals])
            count += 1
        style(g)
        rep["grids"][name] = count

    # ------------------------------------------------------------------ read me with the mapping
    note = out.create_sheet("Read me", 0)
    lines = [
        "Tegra Tracker -> WFX Setup workbook. Upload under Smart Import > Full setup: check the file, then Create everything.",
        "",
        f"Source: {rep['tabs']} tabs (7 visible, 1 hidden 'Lists'). Result: customer Tegra, 6 products, {rep['departments']} departments, {len(PEOPLE)} people, 1 team, 1 project,",
        f"{len(OrderedDict.fromkeys(e['milestone'] for e in events))} milestones, {rep['tasks']} tasks ({rep['events']} events + a sub-task per product), and {len(plan)} detail grids ({sum(rep['grids'].values())} rows).",
        "",
        "BEFORE YOU IMPORT",
        f"1. Sheet Users, column E-mail (yellow): the addresses are placeholders ({EMAIL_DOMAIN}). Replace them with the real ones, or notices cannot be delivered.",
        "2. Sheet Customers: the Tegra contact e-mail (needs-email+tegra@tegra.example) is a placeholder too; the project Summary reminds you to set the real one.",
        "3. Roles and designations are guesses (Ankit B = project manager, the rest team members, Darwin = Tegra customer user). Change them on the Users sheet if wrong.",
        "",
        "HOW THE TRACKER MAPS",
        "Master Sheet: each EVENT row is a task, grouped into milestones by its name. Each product column pair (Planned, Actual) is a sub-task with that product, its planned date and status.",
        "   The event's start and finish are the earliest and latest product dates; its percent done is the share of products with an actual date.",
        "   Responsibility WFX -> owner type WFX; Tegra -> Customer. SPOC -> Responsible (all names in 'Rajanikant + Mayank' are assigned).",
        "Blue Printing Signoff, Gap Tracker, E2E, UAT Accecptence Criteria, Reports + Prints, Integration: each becomes a detail grid (sheet 'Grid - ...') under the task it belongs to.",
        "   Every column is kept. Dates, numbers, people, pick-lists and long text are recognised from the values. Merged Folder cells on Reports + Prints are filled down.",
        "Lists (hidden): not imported; it only feeds the tracker's own drop-downs.",
        "",
        "THINGS TO KNOW",
        "- Dates that fall on a weekend or holiday of the project calendar move to the next working day, as everywhere in the app.",
        "- Garbled characters in the source (a dash that became a question mark) are replaced by a plain dash.",
        "- No dependencies are created: the tracker does not state any. Add them on the Dependencies sheet if you want the dates to follow each other.",
        "- Importing the same file again UPDATES the project instead of duplicating it.",
    ]
    for ln in lines:
        note.append([ln])
    note.column_dimensions["A"].width = 150
    note["A1"].font = Font(bold=True, size=13)
    out.save(dst)
    rep["products"] = len(PRODUCTS)
    return rep


if __name__ == "__main__":
    src = sys.argv[1] if len(sys.argv) > 1 else "Tegra Tracker (3).xlsx"
    dst = sys.argv[2] if len(sys.argv) > 2 else "WFX_Tegra_Setup_Workbook.xlsx"
    print(convert(src, dst))
