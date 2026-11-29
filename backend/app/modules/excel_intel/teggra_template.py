"""Teggra plan template v1, frozen from Tegra_Consolidated_ProjectPlan_V4.xlsx.

One sheet, a title line, the heading row, then one row per task (a row with only the Phase filled is a phase heading).
Strict check: exact sheet name and headings (order free), no extra columns, fixed types and allowed words. Every problem names sheet, row and column.
"""
import difflib
import io
import re
from datetime import date, datetime
from typing import Any

VERSION = "Teggra plan template v1"
SHEET = "Detailed Project Plan-A"
HEADER_ROW = 2  # 1-based; row 1 is a free title line

# (heading, type, required on a task row, allowed words, note)
COLUMNS: list[tuple[str, str, bool, tuple[str, ...], str]] = [
    ("Phase", "text", True, (), "Project phase or stage"),
    ("Task / Activity", "text", True, (), "Task or milestone name"),
    ("Responsible Party", "text", False, (), "JOINT, WFX or the customer name"),
    ("Location", "text", False, (), "Site name, Online or All Location"),
    ("Start Date", "date", True, (), "Planned start"),
    ("End Date", "date", True, (), "Planned finish, not before the start"),
    ("Duration (Days)", "int", False, (), "Whole days"),
    ("Actual Start Date", "date", False, (), "Filled once started; a dash means none yet"),
    ("Actual End Date", "date", False, (), "Filled once finished; a dash means none yet"),
    ("Onsite/Remote", "word", False, ("Onsite", "Remote"), "Onsite or Remote"),
    ("Status", "word", True, ("Done", "Not Started", "In-Progress"), "Done, Not Started or In-Progress"),
    ("Dependencies", "text", False, (), "Free text"),
    ("Resource Allocation", "text", False, (), "Free text"),
    ("Resource Name", "text", False, (), "Person or people"),
    ("Remarks / Notes", "text", False, (), "Free text"),
]
HEADINGS = [c[0] for c in COLUMNS]


def _norm(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip().lower()


NORM = {_norm(h): h for h in HEADINGS}


def _date(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    return None


def check(grids: list) -> dict[str, Any]:
    """grids: SheetGrid list from the workbook reader. Returns {ok, errors, warnings, issues, checked_rows, sheet, template}."""
    issues: list[dict] = []

    def add(sev: str, code: str, msg: str, row: int | None = None, col: str | None = None, sheet: str | None = SHEET):
        issues.append({"severity": sev, "code": code, "message": msg, "sheet": sheet, "row": row, "column": col})

    grid = next((g for g in grids if g.name == SHEET), None)
    if grid is None:
        near = difflib.get_close_matches(SHEET, [g.name for g in grids], n=1, cutoff=0.5)
        add("error", "sheet_missing", f"The sheet '{SHEET}' is missing." + (f" Found '{near[0]}': rename it exactly." if near else f" Sheets found: {', '.join(g.name for g in grids) or 'none'}."), sheet=None)
        return _out(issues, 0)
    if grid.n_rows < HEADER_ROW:
        add("error", "no_header", f"Row {HEADER_ROW} must hold the column headings.")
        return _out(issues, 0)
    head = grid.rows[HEADER_ROW - 1]
    pos: dict[str, int] = {}
    seen_norm: set[str] = set()
    for i, h in enumerate(head):
        if h is None or str(h).strip() == "":
            continue
        n = _norm(h)
        if n in NORM:
            if n in seen_norm:
                add("error", "duplicate_column", f"The column '{NORM[n]}' appears twice.", HEADER_ROW, str(h).strip())
            seen_norm.add(n); pos.setdefault(NORM[n], i)
        else:
            close = difflib.get_close_matches(n, list(NORM), n=1, cutoff=0.6)
            add("error", "unexpected_column", f"'{str(h).strip()}' is not a template column." + (f" Did you mean '{NORM[close[0]]}'?" if close else " Remove it or move it outside the table."), HEADER_ROW, str(h).strip())
    for h in HEADINGS:
        if h not in pos:
            add("error", "missing_column", f"The column '{h}' is missing.", HEADER_ROW, h)
    if any(i["code"] == "missing_column" for i in issues):
        return _out(issues, 0)

    checked = 0
    for ridx in range(HEADER_ROW, grid.n_rows):
        row = grid.rows[ridx]
        n = ridx + 1
        cell = lambda h: row[pos[h]]  # noqa: E731
        filled = [h for h in HEADINGS if cell(h) is not None and str(cell(h)).strip() != ""]
        if not filled:
            continue
        if filled == ["Phase"]:
            continue  # a phase heading row
        checked += 1
        for h, typ, req, allowed, _ in COLUMNS:
            v = cell(h)
            empty = v is None or str(v).strip() in ("", "-", "–", "—") and not req  # V4 writes "-" for "no actual date yet"
            if empty:
                if req:
                    add("error", "required", f"'{h}' is required on a task row.", n, h)
                continue
            if typ == "date" and _date(v) is None:
                add("error", "invalid_date", f"'{v}' is not a date. Use a real Excel date.", n, h)
            elif typ == "int":
                try:
                    f = float(v)
                    if f < 0 or f != int(f):
                        raise ValueError
                except (TypeError, ValueError):
                    add("error", "invalid_number", f"'{v}' must be a whole number of days, 0 or more.", n, h)
            elif typ == "word":
                m = {a.lower(): a for a in allowed}.get(_norm(v))
                if m is None:
                    add("error", "not_allowed", f"'{v}' is not allowed. Use: {', '.join(allowed)}.", n, h)
                elif m != str(v).strip():
                    add("warning", "case", f"'{v}' will be read as '{m}'.", n, h)
        s, e, as_, ae = (_date(cell(h)) for h in ("Start Date", "End Date", "Actual Start Date", "Actual End Date"))
        if s and e and e < s:
            add("error", "date_order", "End Date is before Start Date.", n, "End Date")
        if as_ and ae and ae < as_:
            add("error", "date_order", "Actual End Date is before Actual Start Date.", n, "Actual End Date")
        st = _norm(cell("Status"))
        if st == "done" and not ae:
            add("warning", "done_no_actual", "Status is Done but there is no Actual End Date.", n, "Actual End Date")
        if st == "not started" and (as_ or ae):
            add("warning", "actual_but_not_started", "Actual dates are filled but Status is Not Started.", n, "Status")
    if checked == 0:
        add("error", "no_rows", "There are no task rows under the headings.")
    return _out(issues, checked)


def _out(issues: list[dict], checked: int) -> dict[str, Any]:
    errors = sum(1 for i in issues if i["severity"] == "error")
    return {"template": VERSION, "sheet": SHEET, "ok": errors == 0, "errors": errors, "warnings": len(issues) - errors, "checked_rows": checked, "issues": issues[:500], "truncated": len(issues) > 500}


def blank_xlsx() -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    wb = Workbook(); ws = wb.active; ws.title = SHEET
    ws["A1"] = "Project plan: <customer> <project name>"
    ws["A1"].font = Font(bold=True, size=13)
    ws.append(HEADINGS)
    head = PatternFill("solid", fgColor="1E2A78")
    for c in ws[HEADER_ROW]:
        c.fill, c.font, c.alignment = head, Font(bold=True, color="FFFFFF"), Alignment(wrap_text=True, vertical="center")
    ws.append(["Project Kick Off"])
    ws.append(["Project Kick Off", "Stakeholder identification", "JOINT", "Online", datetime(2026, 2, 2), datetime(2026, 2, 3), 2, None, None, "Remote", "Not Started", None, None, "Asha K", None])
    for i, w in enumerate([22, 44, 18, 22, 14, 14, 12, 16, 16, 14, 14, 24, 20, 20, 36], 1):
        ws.column_dimensions[chr(64 + i)].width = w
    ws.freeze_panes = "A3"
    for col, words in (("J", "Onsite,Remote"), ("K", "Done,Not Started,In-Progress")):
        dv = DataValidation(type="list", formula1=f'"{words}"', allow_blank=True, showErrorMessage=True, errorTitle="Not allowed", error=f"Use one of: {words}")
        ws.add_data_validation(dv); dv.add(f"{col}3:{col}2000")
    for col in "EFHI":
        dv = DataValidation(type="date", operator="greaterThan", formula1="36526", allow_blank=True, showErrorMessage=True, errorTitle="Date needed", error="Enter a real date")
        ws.add_data_validation(dv); dv.add(f"{col}3:{col}2000")
        for r in range(3, 5):
            ws[f"{col}{r}"].number_format = "yyyy-mm-dd"
    note = wb.create_sheet("Read me")
    for line in [VERSION, "", f"Sheet name: {SHEET}. Row 1 is a title (free text). Row {HEADER_ROW} holds the column headings exactly as given. Do not rename, add or remove columns.",
                 "A row with only the Phase filled is a phase heading. Every other row is a task and needs Phase, Task / Activity, Start Date, End Date and Status.", ""] + [f"{h}: {t}{' (required)' if r else ''}{' - ' + ', '.join(a) if a else ''}. {n}" for h, t, r, a, n in COLUMNS]:
        note.append([line])
    note.column_dimensions["A"].width = 120
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()
