"""Bringing customer support in from outside: the allocation sheet (Excel) and support tasks from issue IDs.

Allocation sheet: each sheet is one department ("Project Allocation Ops", "Project Allocation FA" ...), each row a customer ("Client"), with
Impl/Support, Support Type, Report Priority and one column per role (Support Execution - 1, Escalation Manager, IMPL Execution-1, BI Consultant,
Project Manager, Account Manager, Customer Success Manager, VP's ...). People are matched to users by name; customers are matched, never created.
An empty cell leaves that role as it was. Every import is previewed first; nothing is saved until it is committed.

Issue IDs: pasted (one per line, optionally with a title) or uploaded as Excel (Issue ID, Title, Department, Role, Priority, Due date,
Estimate (h), Description). Each new issue ID becomes a support task routed to whoever holds its role; IDs already imported are skipped.
"""

import io
import json
import re
import uuid
from datetime import date, datetime
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.support import _customer_or_404, _editor, _next_ref, _out_many, _tell, holder, roles
from app.core.audit import write_audit
from app.config import get_settings
from app.core.deps import get_db, internal_only
from app.models import Customer, Department, User
from app.models.support import CustomerDepartment, SupportAssignment, SupportTask

router = APIRouter()
MAX_ROWS = 3000

# Header (letters and digits only, lower case) -> role code. Admin-renamed roles also match on their own name.
ROLE_HEADERS = {
    "supportexecution1": "support_exec_1", "supportexecution": "support_exec_1", "supportexecution2": "support_exec_2",
    "escalationmanager": "escalation_manager", "escalation": "escalation_manager",
    "implexecution1": "impl_exec_1", "implexecution2": "impl_exec_2", "implexecution3": "impl_exec_3",
    "implconsultants": "impl_exec_1", "implconsultant": "impl_exec_1", "implementationexecution1": "impl_exec_1",
    "implementationexecution2": "impl_exec_2", "implementationexecution3": "impl_exec_3",
    "biconsultant": "bi_consultant", "bi": "bi_consultant",
    "projectmanager": "project_manager", "pm": "project_manager",
    "accountmanager": "account_manager", "am": "account_manager",
    "customersuccessmanager": "customer_success", "csm": "customer_success",
    "vps": "vp", "vp": "vp",
}
CUSTOMER_HEADERS = {"client", "customer", "customername", "clientname"}
ENGAGEMENT_WORDS = {"support": "support", "implementation": "implementation", "impl": "implementation", "onhold": "on_hold", "hold": "on_hold",
                    "drop": "drop", "dropped": "drop"}
TYPE_WORDS = {"straight": "straight", "low": "low", "med": "med", "medium": "med", "high": "high", "complex": "complex"}
REPORT_WORDS = {"low": "low", "med": "med", "medium": "med", "high": "high", "onhold": "on_hold"}
PRIORITY_WORDS = {"low": "low", "p4": "low", "medium": "medium", "med": "medium", "normal": "medium", "p3": "medium", "high": "high", "p2": "high",
                  "critical": "critical", "urgent": "critical", "blocker": "critical", "p1": "critical"}
TEMPLATE_ROLE_COLUMNS = ("Support Execution - 1", "Support Execution - 2", "Escalation Manager", "IMPL Execution-1", "IMPL Execution-2", "IMPL Execution-3",
                         "BI Consultant", "Report Priority", "Project Manager", "Account Manager", "Customer Success Manager", "VP's")


def _key(v) -> str:
    return re.sub(r"[^a-z0-9]", "", str(v or "").lower())


def _text(v) -> str:
    return re.sub(r"\s+", " ", str(v)).strip() if v is not None else ""


async def _read(file: UploadFile) -> bytes:
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"The file is over {get_settings().max_upload_mb} MB")
    if not data:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The file is empty")
    return data


def _sheets(data: bytes) -> list[tuple[str, list[tuple]]]:
    """Every sheet with its rows; the header is the first row that has at least two filled cells."""
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception as e:  # noqa: BLE001 - any unreadable file is the same answer to the user
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That is not an Excel file (.xlsx) we can read") from e
    out = []
    for ws in wb.worksheets:
        rows = []
        for r in ws.iter_rows(values_only=True):
            rows.append(r)
            if len(rows) > MAX_ROWS:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Sheet {ws.title} has more than {MAX_ROWS} rows")
        while rows and sum(1 for c in rows[0] if _text(c)) < 2:
            rows.pop(0)
        if rows:
            out.append((ws.title, rows))
    wb.close()
    return out


class People:
    """Matches names from a sheet to active staff: the full name, else a unique 'starts with', else a unique first name."""

    def __init__(self, db: Session):
        self.users = [u for u in db.scalars(select(User).where(User.status == "ACTIVE", User.account_type != "customer"))]
        self.full = {}
        for u in self.users:
            self.full.setdefault(_text(u.full_name).lower(), []).append(u)
        self.cache: dict[str, Optional[User]] = {}

    def find(self, name: str) -> Optional[User]:
        n = _text(name).lower()
        if n in self.cache:
            return self.cache[n]
        hit = self.full.get(n, [])
        if len(hit) != 1:
            hit = [u for u in self.users if _text(u.full_name).lower().startswith(n + " ")]
        if len(hit) != 1:
            first = n.split(" ")[0]
            hit = [u for u in self.users if _text(u.full_name).lower().split(" ")[0] == first] if " " not in n else []
        self.cache[n] = hit[0] if len(hit) == 1 else None
        return self.cache[n]


def _dept_guess(sheet: str, depts: list[Department]) -> Optional[Department]:
    """'Project Allocation Ops' -> the department whose code or name is 'Ops'."""
    rest = _key(re.sub(r"(?i)project|allocation|sheet|support", " ", sheet))
    if not rest:
        return None
    for d in depts:
        if rest in (_key(d.code), _key(d.name)):
            return d
    return None


# ------------------------------------------------------------------------------------------------ allocation sheet
@router.get("/import/allocation/template")
def allocation_template(_: User = Depends(internal_only)):
    wb = Workbook()
    ws = wb.active
    ws.title = "Project Allocation Ops"
    head = ("Client", "Impl/Support", "Support Type") + TEMPLATE_ROLE_COLUMNS
    ws.append(head)
    ws.append(("Example Customer Pvt Ltd", "Support", "Low", "First Person", "Second Person", "Escalation Person", "", "", "", "BI Person", "Med", "",
               "Account Person", "Success Person", "VP Person"))
    for c in ws[1]:
        c.font, c.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F2A44")
    for i, h in enumerate(head, start=1):
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(14, len(h) + 4)
    notes = wb.create_sheet("How to fill")
    for line in (
        "One sheet per department. Name each sheet after the department, e.g. 'Project Allocation ERP' or just 'ERP'.",
        "Or add a 'Department' column instead. Departments must exist under Masters > Departments.",
        "Client: the customer's name or code, as in Masters > Customers. Customers are matched, never created.",
        "Impl/Support: Implementation, Support, On Hold or Drop. Support Type: Straight, Low, Med, High or Complex.",
        "Report Priority: Low, Med, High or On Hold.",
        "Role columns: a person's full name as in Users. An empty cell leaves that role unchanged.",
        "Delete the example row before importing.",
    ):
        notes.append((line,))
    notes.column_dimensions["A"].width = 120
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Customer_Allocation_Template.xlsx"'})


@router.post("/import/allocation")
async def import_allocation(file: UploadFile = File(...), customer_id: Optional[uuid.UUID] = Form(None), sheet_departments: Optional[str] = Form(None),
                            commit: bool = Form(False), db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """Reads the allocation sheet and says, row by row, what would change. With commit it saves it.
    sheet_departments (JSON {sheet name: department id}) overrides the department guessed from each sheet's name."""
    _editor(user)
    only = _customer_or_404(db, customer_id, user) if customer_id else None
    try:
        chosen = {k: uuid.UUID(v) for k, v in json.loads(sheet_departments or "{}").items() if v}
    except (ValueError, AttributeError) as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "sheet_departments must map sheet names to department ids") from e
    data = await _read(file)
    depts = list(db.scalars(select(Department).where(Department.status != "INACTIVE")))
    dept_by_id = {d.id: d for d in depts}
    customers = list(db.scalars(select(Customer).where(Customer.status == "ACTIVE")))
    cust_by_key = {}
    for c in customers:
        cust_by_key.setdefault(_key(c.name), c)
        cust_by_key.setdefault(_key(c.code), c)
    role_list = [r for r in roles(db) if r.is_active]
    role_by_code = {r.code: r for r in role_list}
    role_by_name = {_key(r.name): r for r in role_list}
    people = People(db)

    sheets_out, rows_out = [], []
    unmatched_people: dict[str, int] = {}
    unmatched_customers: list[str] = []
    stats = {"rows": 0, "customers": set(), "slots": 0, "departments_added": 0, "skipped": 0}
    touched: set = set()

    for sheet, rows in _sheets(data):
        head = [_key(h) for h in rows[0]]
        col_customer = next((i for i, h in enumerate(head) if h in CUSTOMER_HEADERS), None)
        col_dept = next((i for i, h in enumerate(head) if h in ("department", "dept")), None)
        col_eng = next((i for i, h in enumerate(head) if h in ("implsupport", "engagement", "status", "supportimpl")), None)
        col_type = next((i for i, h in enumerate(head) if h == "supporttype"), None)
        col_rp = next((i for i, h in enumerate(head) if h == "reportpriority"), None)
        role_cols = []
        for i, h in enumerate(head):
            r = role_by_code.get(ROLE_HEADERS.get(h, "")) or role_by_name.get(h)
            if r:
                role_cols.append((i, r, _text(rows[0][i])))
        if col_customer is None and only is None:
            sheets_out.append({"name": sheet, "department": None, "rows": 0, "note": "No 'Client' column, so this sheet was skipped."})
            continue
        if not role_cols and col_eng is None:
            sheets_out.append({"name": sheet, "department": None, "rows": 0, "note": "No role columns found, so this sheet was skipped."})
            continue
        sheet_dept = dept_by_id.get(chosen[sheet]) if sheet in chosen else _dept_guess(sheet, depts)
        n_rows = 0
        for ri, row in enumerate(rows[1:], start=2):
            cell = lambda i: _text(row[i]) if i is not None and i < len(row) else ""  # noqa: E731
            cname = cell(col_customer)
            if col_customer is not None and not cname:
                continue
            n_rows += 1
            stats["rows"] += 1
            out = {"sheet": sheet, "row": ri, "customer": cname or (only.name if only else ""), "department": None, "status": "ok", "changes": [], "warnings": []}
            rows_out.append(out)
            c = cust_by_key.get(_key(cname)) if cname else only
            if c is None:
                out["status"] = "error"
                out["warnings"].append("No customer with this name or code. Create it under Masters > Customers first.")
                unmatched_customers.append(cname)
                continue
            if only and c.id != only.id:
                out["status"] = "skipped"
                out["warnings"].append(f"Another customer ({c.name}); this import is for {only.name} only.")
                stats["skipped"] += 1
                continue
            out["customer"] = c.name
            d = None
            if col_dept is not None and cell(col_dept):
                d = next((x for x in depts if _key(cell(col_dept)) in (_key(x.code), _key(x.name))), None)
                if d is None:
                    out["status"] = "error"
                    out["warnings"].append(f"Department '{cell(col_dept)}' is not in Masters > Departments.")
                    continue
            d = d or sheet_dept
            if d is None:
                out["status"] = "error"
                out["warnings"].append("Which department? Pick one for this sheet, or add a 'Department' column.")
                continue
            out["department"] = d.name
            eng = ENGAGEMENT_WORDS.get(_key(cell(col_eng))) if cell(col_eng) else None
            if cell(col_eng) and not eng:
                out["warnings"].append(f"Impl/Support '{cell(col_eng)}' not understood; left as it was.")
            typ = TYPE_WORDS.get(_key(cell(col_type))) if cell(col_type) else None
            if cell(col_type) and not typ:
                out["warnings"].append(f"Support type '{cell(col_type)}' not understood; left as it was.")
            rp = REPORT_WORDS.get(_key(cell(col_rp))) if cell(col_rp) else None
            if cell(col_rp) and not rp:
                out["warnings"].append(f"Report priority '{cell(col_rp)}' not understood; left as it was.")

            cd = db.scalar(select(CustomerDepartment).where(CustomerDepartment.customer_id == c.id, CustomerDepartment.department_id == d.id))
            if cd is None:
                pos = len(list(db.scalars(select(CustomerDepartment.id).where(CustomerDepartment.customer_id == c.id))))
                cd = CustomerDepartment(customer_id=c.id, department_id=d.id, engagement=eng or "support", position=pos)
                db.add(cd)
                db.flush()
                out["changes"].append(f"Adds {d.name}")
                stats["departments_added"] += 1
            for attr, v, label in (("engagement", eng, "Status"), ("support_type", typ, "Support type"), ("report_priority", rp, "Report priority")):
                if v and getattr(cd, attr) != v:
                    setattr(cd, attr, v)
                    out["changes"].append(f"{label}: {cell({'engagement': col_eng, 'support_type': col_type, 'report_priority': col_rp}[attr])}")
                if v and not getattr(c, attr):  # the customer as a whole takes the first value it gets
                    setattr(c, attr, v)
            for i, role, header in role_cols:
                name = cell(i)
                if not name:
                    continue
                u = people.find(name)
                if u is None:
                    out["warnings"].append(f"{header}: no user called '{name}'.")
                    unmatched_people[name] = unmatched_people.get(name, 0) + 1
                    continue
                cur = db.scalar(select(SupportAssignment).where(SupportAssignment.customer_id == c.id, SupportAssignment.department_id == d.id,
                                                                SupportAssignment.role_id == role.id))
                if cur and cur.user_id == u.id:
                    continue
                if cur:
                    cur.user_id = u.id
                else:
                    db.add(SupportAssignment(customer_id=c.id, department_id=d.id, role_id=role.id, user_id=u.id))
                out["changes"].append(f"{role.name}: {u.full_name}")
                stats["slots"] += 1
            if out["warnings"] and out["status"] == "ok":
                out["status"] = "warning"
            stats["customers"].add(c.id)
            touched.add(c.id)
        sheets_out.append({"name": sheet, "department": {"id": str(sheet_dept.id), "name": sheet_dept.name} if sheet_dept else None, "rows": n_rows,
                           "note": None if sheet_dept or col_dept is not None else "Pick the department for this sheet."})

    if commit:
        for cid in touched:
            write_audit(db, user, "import", "customer_allocation", cid, after={"file": (file.filename or "")[:200]})
        db.commit()
    else:
        db.rollback()
    return {
        "committed": commit,
        "sheets": sheets_out,
        "rows": rows_out,
        "departments": [{"id": str(d.id), "name": d.name} for d in sorted(depts, key=lambda x: x.name)],
        "summary": {"rows": stats["rows"], "customers": len(stats["customers"]), "slots": stats["slots"], "departments_added": stats["departments_added"],
                    "skipped": stats["skipped"], "errors": sum(1 for r in rows_out if r["status"] == "error"),
                    "unmatched_people": sorted(unmatched_people, key=lambda k: -unmatched_people[k]),
                    "unmatched_customers": sorted(set(unmatched_customers))},
    }


# ------------------------------------------------------------------------------------------------ tasks from issue IDs
TASK_HEADERS = {
    "issueid": "id", "issue": "id", "id": "id", "ticket": "id", "ticketid": "id", "ticketno": "id", "issueno": "id", "ref": "id", "key": "id",
    "title": "title", "summary": "title", "subject": "title", "task": "title",
    "department": "department", "dept": "department", "module": "department",
    "role": "role", "function": "role",
    "priority": "priority",
    "duedate": "due", "due": "due", "targetdate": "due",
    "estimate": "est", "estimateh": "est", "estimatehours": "est", "effort": "est", "hours": "est",
    "description": "description", "details": "description", "issuedescription": "title",
    "remarks": "remarks", "remark": "remarks", "comments": "remarks",
    "issuetype": "issue_type", "type": "issue_type", "category": "issue_type",
    "raisedby": "raised_by", "source": "raised_by",
}
ISSUE_WORDS = {"alertimprovement": "alert_improvement", "alertimprovements": "alert_improvement", "alert": "alert_improvement", "bug": "bug", "bugs": "bug",
               "ccr": "ccr", "changerequest": "ccr", "configuration": "configuration", "config": "configuration", "dataupdate": "data_update",
               "explanation": "explanation", "newdevelopment": "new_development", "newdev": "new_development", "performance": "performance",
               "productimprovement": "product_improvement"}
RAISED_WORDS = {"client": "client", "clients": "client", "customer": "client", "impl": "impl", "implementation": "impl", "internal": "impl"}


def _date(v) -> Optional[date]:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    s = _text(v)
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%d.%m.%Y", "%d-%b-%Y", "%d %b %Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def _task_rows(text: str | None, data: bytes | None) -> list[dict]:
    """Rows as dicts with id/title/department/role/priority/due/est/description, from a pasted list or an Excel sheet."""
    raw: list[list] = []
    if data:
        sheets = _sheets(data)
        if sheets:
            raw = [list(r) for r in sheets[0][1]]
    elif text:
        for line in text.splitlines():
            if not line.strip():
                continue
            if "\t" in line:
                raw.append(line.split("\t"))
            else:  # "ISSUE-123 Title of it" / "ISSUE-123 - Title" / "ISSUE-123: Title"
                m = re.match(r"\s*([^\s,;:]+)\s*[,;:\-–]?\s*(.*)$", line)
                raw.append([m.group(1), m.group(2)] if m else [line])
    if not raw:
        return []
    head = [TASK_HEADERS.get(_key(h)) for h in raw[0]]
    if "id" in head:
        body = raw[1:]
    else:  # no header row: issue ID, title, then the rest in the template's order
        head = ["id", "title", "issue_type", "raised_by", "department", "role", "priority", "due", "est", "remarks"]
        body = raw
    out = []
    for r in body:
        d = {k: r[i] for i, k in enumerate(head) if k and i < len(r) and r[i] not in (None, "")}
        if _text(d.get("id")):
            out.append(d)
    if len(out) > MAX_ROWS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"More than {MAX_ROWS} issues at once")
    return out


@router.get("/import/tasks/template")
def tasks_template(_: User = Depends(internal_only)):
    wb = Workbook()
    ws = wb.active
    ws.title = "Issues"
    head = ("Issue ID", "Issue Description", "Issue Type", "Raised By", "Department", "Role", "Priority", "Due date", "Estimate (h)", "Remarks")
    ws.append(head)
    ws.append(("HD-1001", "GRN report shows wrong totals", "Bug", "Client", "ERP", "Support Execution 1", "High", date.today().isoformat(), 4, "Reported by the customer"))
    for c in ws[1]:
        c.font, c.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="1F2A44")
    for i, h in enumerate(head, start=1):
        ws.column_dimensions[ws.cell(1, i).column_letter].width = max(14, len(h) + 6)
    buf = io.BytesIO()
    wb.save(buf)
    return Response(buf.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="Support_Issues_Template.xlsx"'})


@router.post("/import/tasks")
async def import_tasks(customer_id: uuid.UUID = Form(...), text: Optional[str] = Form(None), file: Optional[UploadFile] = File(None),
                       department_id: Optional[uuid.UUID] = Form(None), role_id: Optional[uuid.UUID] = Form(None), commit: bool = Form(False),
                       db: Session = Depends(get_db), user: User = Depends(internal_only)):
    """Support tasks from issue IDs for one customer. Each row: what would be created (and for whom) or why it is skipped. Commit creates them."""
    c = _customer_or_404(db, customer_id, user)
    data = await _read(file) if file is not None and file.filename else None
    rows = _task_rows(text, data)
    if not rows:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "No issue IDs found. Paste one per line, or upload the issues sheet.")
    mine = {r.department_id: r for r in db.scalars(select(CustomerDepartment).where(CustomerDepartment.customer_id == c.id))}
    dnames = {d.id: d for d in db.scalars(select(Department).where(Department.id.in_(list(mine))))} if mine else {}
    if department_id and department_id not in mine:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That department is not set up for this customer")
    role_list = [r for r in roles(db) if r.is_active]
    role_by = {}
    for r in role_list:
        role_by[_key(r.name)] = r
        role_by[_key(r.code)] = r
        role_by.setdefault(_key(r.function), r)
    for h, code in ROLE_HEADERS.items():
        r = next((x for x in role_list if x.code == code), None)
        if r:
            role_by.setdefault(h, r)
    default_role = next((r for r in role_list if r.id == role_id), None) if role_id else None
    existing = {(e or "").strip().lower(): ref for e, ref in db.execute(select(SupportTask.external_ref, SupportTask.ref).where(SupportTask.customer_id == c.id, SupportTask.external_ref.is_not(None)))}
    seen: set = set()
    out, created = [], []
    for r in rows:
        ext = _text(r.get("id"))[:60]
        item = {"issue_id": ext, "title": _text(r.get("title")) or f"Issue {ext}", "department": None, "role": None, "assignee": None,
                "priority": "medium", "due_date": None, "status": "new", "note": None, "ref": None,
                "issue_type": ISSUE_WORDS.get(_key(r.get("issue_type"))), "raised_by": RAISED_WORDS.get(_key(r.get("raised_by")), "client")}
        out.append(item)
        if ext.lower() in existing or ext.lower() in seen:
            item["status"], item["note"] = "skipped", f"Already imported as {existing.get(ext.lower(), 'a row above')}"
            continue
        seen.add(ext.lower())
        did = department_id
        if r.get("department"):
            hit = next((k for k, d in dnames.items() if _key(r["department"]) in (_key(d.code), _key(d.name))), None)
            if hit is None:
                item["status"], item["note"] = "error", f"Department '{_text(r['department'])}' is not set up for {c.name}"
                continue
            did = hit
        role = role_by.get(_key(r.get("role"))) if r.get("role") else default_role
        if r.get("role") and role is None:
            item["note"] = f"Role '{_text(r['role'])}' not known; no role set"
        pr = PRIORITY_WORDS.get(_key(r.get("priority")), "medium") if r.get("priority") else "medium"
        due = _date(r.get("due")) if r.get("due") else None
        try:
            est = float(r["est"]) if r.get("est") not in (None, "") else None
        except (TypeError, ValueError):
            est = None
        who = holder(db, c.id, did, role.id if role else None)
        item.update(department=dnames[did].name if did in dnames else None, role=role.name if role else None, priority=pr,
                    due_date=due.isoformat() if due else None)
        if who:
            u = db.get(User, who)
            item["assignee"] = u.full_name if u else None
        if commit:
            ref, seq = _next_ref(db, c)
            t = SupportTask(ref=ref, seq=seq, customer_id=c.id, department_id=did, role_id=role.id if role else None, title=item["title"][:300],
                            description=_text(r.get("description"))[:8000] or None, external_ref=ext, priority=pr, assignee_id=who, due_date=due,
                            effort_estimate_h=est if est is None or 0 <= est <= 10000 else None, customer_visible=True, created_by=user.id, status="open",
                            issue_type=item["issue_type"], raised_by=item["raised_by"], remarks=_text(r.get("remarks"))[:8000] or None,
                            assigned_team="impl" if role and role.side == "implementation" else "support" if role and role.side == "support" else None)
            db.add(t)
            db.flush()
            item["ref"], item["status"] = ref, "created"
            created.append(t)
    if commit and created:
        write_audit(db, user, "import", "support_task", c.id, after={"created": len(created)})
        for t in created:
            _tell(db, t, t.assignee_id, user)
        db.commit()
    return {"committed": commit, "items": out,
            "summary": {"new": sum(1 for i in out if i["status"] in ("new", "created")), "skipped": sum(1 for i in out if i["status"] == "skipped"),
                        "errors": sum(1 for i in out if i["status"] == "error"), "queued": sum(1 for i in out if i["status"] in ("new", "created") and not i["assignee"])},
            "tasks": _out_many(db, created, user) if commit else []}
