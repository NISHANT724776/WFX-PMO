"""One workbook that sets up everything: masters, the project, and the Teggra plan.

Sheets (all but the Project and plan sheets are the Master Import sheets and are optional):
  Customers, Products, Locations, Departments, Resources, Status words, Customer products
  Project                  one row: Customer, Project code, Project name, Start date, Go-live date, Current stage, Grace days, Products, Sites
  Detailed Project Plan-A  the frozen Teggra plan template v1
Preview checks all of it and writes nothing. Commit repeats the checks, then creates masters, project and plan in that order,
and undoes what it made if a later step fails.
"""
import hashlib
import io
import re
import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.storage import get_storage
from app.models import Customer, ImportBatch, Location, Product, Project, ProjectProduct, ProjectSite, User
from app.modules.excel_intel import committer, service as plan_service, teggra_template
from app.modules.excel_intel.profiler import norm_header
from app.modules.master_import import service as masters

PROJECT_SHEET = "Project"
PROJECT_COLUMNS = ["Customer", "Project code", "Project name", "Start date", "Go-live date", "Current stage", "Grace days", "Products", "Sites"]
REQUIRED = ("Customer", "Project code", "Project name")


def _norm(v: Any) -> str:
    return re.sub(r"\s+", " ", str(v if v is not None else "")).strip().lower()


def _date(v: Any) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    if isinstance(v, str):
        try:
            return date.fromisoformat(v.strip()[:10])
        except ValueError:
            return None
    return None


def _split(v: Any) -> list[str]:
    return [x.strip() for x in re.split(r"[,;\n]", str(v or "")) if x.strip()]


def read_project_row(grids: list) -> tuple[dict | None, list[dict]]:
    """The Project sheet's single data row as a dict, plus problems."""
    issues: list[dict] = []
    g = next((g for g in grids if g.name == PROJECT_SHEET), None)
    if g is None:
        return None, [{"severity": "error", "code": "project_sheet_missing", "message": f"The sheet '{PROJECT_SHEET}' is missing.", "sheet": None, "row": None, "column": None}]
    head = {_norm(h): i for i, h in enumerate(g.rows[0] if g.rows else []) if h is not None}
    for col in PROJECT_COLUMNS:
        if _norm(col) not in head and col in REQUIRED:
            issues.append({"severity": "error", "code": "missing_column", "message": f"The column '{col}' is missing on the Project sheet.", "sheet": PROJECT_SHEET, "row": 1, "column": col})
    rows = [r for r in g.rows[1:] if any(c is not None and str(c).strip() for c in r)]
    if not rows:
        issues.append({"severity": "error", "code": "no_project_row", "message": "The Project sheet needs one row describing the project.", "sheet": PROJECT_SHEET, "row": 2, "column": None})
    elif len(rows) > 1:
        issues.append({"severity": "error", "code": "many_project_rows", "message": f"The Project sheet has {len(rows)} rows. One workbook sets up one project.", "sheet": PROJECT_SHEET, "row": 3, "column": None})
    if issues:
        return None, issues
    r = rows[0]
    get = lambda c: r[head[_norm(c)]] if _norm(c) in head and head[_norm(c)] < len(r) else None  # noqa: E731
    return {c: get(c) for c in PROJECT_COLUMNS}, []


def preview(db: Session, user: User, filename: str, data: bytes, cfg: dict | None = None) -> dict[str, Any]:
    cfg = cfg or {}
    grids = masters.load_grids(filename, data)
    mrep = masters.public(masters.analyze(db, filename, data, cfg))
    entity_sheets = [s for s in mrep["sheets"] if s["entity"]]
    plan = teggra_template.check(grids)
    row, issues = read_project_row(grids)
    p = None
    if row:
        p, more = validate_project(db, row, mrep)
        issues += more
    blocking: list[str] = []
    if entity_sheets and not mrep["can_commit"]:
        blocking.append("The master data sheets have problems to fix first.")
    if entity_sheets and mrep["rejected"] and not cfg.get("confirm_rejected"):
        blocking.append(f"{mrep['rejected']} master row(s) are rejected. Fix them, or confirm leaving them out.")
    if any(i["severity"] == "error" for i in issues):
        blocking.append("The Project sheet has errors.")
    if not plan["ok"]:
        blocking.append(f"The plan sheet does not follow the {teggra_template.VERSION}.")
    return {"masters": {"sheets": entity_sheets, "can_commit": mrep["can_commit"], "rejected": mrep["rejected"], "issues": mrep["issues"][:200], "blocking": mrep["blocking"]},
            "project": {"row": {k: (v.isoformat() if isinstance(v, (date, datetime)) else v) for k, v in (row or {}).items()}, "issues": issues, "parsed": p},
            "plan": plan, "blocking": blocking, "can_commit": not blocking}


def validate_project(db: Session, row: dict, mrep: dict) -> tuple[dict, list[dict]]:
    """Check the Project row against the database plus the masters this same file will create."""
    issues: list[dict] = []
    add = lambda sev, code, msg, col: issues.append({"severity": sev, "code": code, "message": msg, "sheet": PROJECT_SHEET, "row": 2, "column": col})  # noqa: E731

    def planned(entity: str) -> set[str]:
        out: set[str] = set()
        for s in mrep["sheets"]:
            if s["entity"] == entity:
                for r in s.get("rows", []):
                    if r["action"] in ("create", "update", "skip"):
                        out |= {_norm(r["values"].get("code")), _norm(r["values"].get("name"))}
        return out - {""}

    for c in REQUIRED:
        if row.get(c) is None or not str(row[c]).strip():
            add("error", "required", f"'{c}' is required.", c)
    cust = str(row.get("Customer") or "").strip()
    cust_ok = db.scalar(select(Customer.id).where((Customer.code.ilike(cust)) | (Customer.name.ilike(cust)))) if cust else None
    if cust and cust_ok is None and _norm(cust) not in planned("customers"):
        add("error", "unknown_customer", f"Customer '{cust}' does not exist and is not on the Customers sheet of this file.", "Customer")
    code = str(row.get("Project code") or "").strip()
    if code and not re.fullmatch(r"[A-Za-z0-9._-]{1,50}", code):
        add("error", "invalid_code", "Project code may use letters, numbers, - _ . only.", "Project code")
    if code and db.scalar(select(Project.id).where(Project.code.ilike(code))):
        add("error", "duplicate_project", f"A project with code '{code}' already exists.", "Project code")
    s, e = _date(row.get("Start date")), _date(row.get("Go-live date"))
    for col, v, d in (("Start date", row.get("Start date"), s), ("Go-live date", row.get("Go-live date"), e)):
        if v not in (None, "") and d is None:
            add("error", "invalid_date", f"'{v}' is not a date.", col)
    if s and e and e < s:
        add("error", "date_order", "Go-live date is before the start date.", "Go-live date")
    grace = row.get("Grace days")
    g = 0
    if grace not in (None, ""):
        try:
            g = int(float(grace))
            if g < 0 or g > 60:
                raise ValueError
        except (TypeError, ValueError):
            add("error", "invalid_number", "Grace days must be a whole number from 0 to 60.", "Grace days")
    prods = _split(row.get("Products"))
    for x in prods:
        if db.scalar(select(Product.id).where((Product.code.ilike(x)) | (Product.name.ilike(x)))) is None and _norm(x) not in planned("products"):
            add("error", "unknown_product", f"Product '{x}' does not exist and is not on the Products sheet of this file.", "Products")
    sites = _split(row.get("Sites"))
    for x in sites:
        if db.scalar(select(Location.id).where((Location.code.ilike(x)) | (Location.name.ilike(x)))) is None and _norm(x) not in planned("locations"):
            add("error", "unknown_location", f"Site '{x}' does not exist and is not on the Locations sheet of this file.", "Sites")
    return {"customer": cust, "code": code, "name": str(row.get("Project name") or "").strip(), "start": s.isoformat() if s else None, "go_live": e.isoformat() if e else None,
            "stage": (str(row.get("Current stage")).strip() if row.get("Current stage") else None), "grace_days": g, "products": prods, "sites": sites}, issues


class WorkbookError(Exception):
    pass


def commit(db: Session, user: User, filename: str, data: bytes, cfg: dict | None = None) -> dict[str, Any]:
    from app.api.governance import set_stage

    cfg = cfg or {}
    rep = preview(db, user, filename, data, cfg)
    if not rep["can_commit"]:
        raise WorkbookError("Problems remain: " + "; ".join(rep["blocking"]))
    created = {"master_batch": None, "project": None}
    result: dict[str, Any] = {}
    try:
        if rep["masters"]["sheets"]:
            m = masters.commit(db, user, filename, data, cfg)
            created["master_batch"] = m["batch_id"]; result["masters"] = m
        pr = rep["project"]["parsed"]
        cust = db.scalar(select(Customer).where((Customer.code.ilike(pr["customer"])) | (Customer.name.ilike(pr["customer"]))))
        project = Project(customer_id=cust.id, code=pr["code"], name=pr["name"], start_date=date.fromisoformat(pr["start"]) if pr["start"] else None,
                          target_go_live=date.fromisoformat(pr["go_live"]) if pr["go_live"] else None, delay_grace_days=pr["grace_days"])
        db.add(project); db.flush()
        created["project"] = project.id
        for x in pr["products"]:
            prod = db.scalar(select(Product).where((Product.code.ilike(x)) | (Product.name.ilike(x))))
            db.add(ProjectProduct(project_id=project.id, product_id=prod.id))
        for x in pr["sites"]:
            loc = db.scalar(select(Location).where((Location.code.ilike(x)) | (Location.name.ilike(x))))
            db.add(ProjectSite(project_id=project.id, location_id=loc.id))
        if pr["stage"]:
            set_stage(db, user, project, pr["stage"], "Set by the project workbook")
        write_audit(db, user, "create", "project", project.id, after={"code": project.code, "source": "project_workbook"})
        db.commit()
        result["project"] = {"id": str(project.id), "code": project.code}
        # the plan goes through the normal Smart Import pipeline, so dates, revisions and audit behave exactly as usual
        ext = ".xlsx" if filename.lower().endswith(".xlsx") else ".xlsx"
        b = ImportBatch(filename=filename, stored_name=get_storage().save(data, ext), size_bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), ext=ext,
                        uploaded_by=user.id, purpose="new_tracker", meta={"intended_project_id": str(project.id), "source": "project_workbook"})
        db.add(b); db.commit()
        plan_service.analyze_batch(b.id)
        db.expire_all()
        b = db.get(ImportBatch, b.id)
        if b.status != "ready":
            raise WorkbookError(f"The plan could not be analysed: {b.error or b.status}")
        for sh in b.sheets:
            sh.enabled = sh.name == teggra_template.SHEET
        db.commit()
        plan_service.run_validation(db, b)
        out = committer.commit(db, b, user, project.id, "create_only", True, None)
        result["plan"] = {"batch_id": str(b.id), **(out if isinstance(out, dict) else {})}
    except Exception as e:  # undo what this run created, then say why
        db.rollback()
        undone = []
        if created["project"]:
            p = db.get(Project, created["project"])
            if p is not None:
                db.delete(p); db.commit(); undone.append("project")
        if created["master_batch"]:
            mb = db.get(masters.MasterImportBatch, uuid.UUID(created["master_batch"]))
            if mb is not None:
                try:
                    masters.rollback(db, user, mb); undone.append("masters")
                except Exception:  # noqa: BLE001  (best effort: masters in use stay)
                    db.rollback()
        raise WorkbookError(f"{e} Nothing was kept: undid {', '.join(undone) or 'nothing'}.") from e
    return result


def blank_xlsx() -> bytes:
    """Master template sheets + a Project sheet + the Teggra plan sheet, all in one file."""
    import openpyxl
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = openpyxl.load_workbook(io.BytesIO(masters.template_xlsx()))
    wb.remove(wb["Read me"])
    ws = wb.create_sheet(PROJECT_SHEET, 0)
    ws.append(PROJECT_COLUMNS)
    ws.append(["Aurora Apparel Pvt Ltd", "AURORA-ERP", "Aurora ERP rollout", datetime(2026, 2, 2), datetime(2026, 9, 30), "Requirement gathering", 3, "PLM, ERP", "Aurora HQ - Mumbai"])
    head = PatternFill("solid", fgColor="1E2A78")
    for c in ws[1]:
        c.fill, c.font, c.alignment = head, Font(bold=True, color="FFFFFF"), Alignment(wrap_text=True)
    for col in "DE":
        ws[f"{col}2"].number_format = "yyyy-mm-dd"
    for i in range(1, len(PROJECT_COLUMNS) + 1):
        ws.column_dimensions[chr(64 + i)].width = 24
    plan = openpyxl.load_workbook(io.BytesIO(teggra_template.blank_xlsx()))
    src = plan[teggra_template.SHEET]
    dst = wb.create_sheet(teggra_template.SHEET)
    for row in src.iter_rows():
        for c in row:
            d = dst.cell(row=c.row, column=c.column, value=c.value)
            if c.has_style:
                d.font, d.fill, d.alignment, d.number_format = c.font.copy(), c.fill.copy(), c.alignment.copy(), c.number_format
    for k, dim in src.column_dimensions.items():
        dst.column_dimensions[k].width = dim.width
    dst.freeze_panes = "A3"
    for dv in src.data_validations.dataValidation:
        dst.add_data_validation(dv)
    note = wb.create_sheet("Read me", 0)
    for line in ["WFX Flow: project workbook (one file sets up everything)", "",
                 "1. Master sheets (Customers, Products, Locations, Departments, Resources, Status words, Customer products) are optional. Delete the ones you do not need.",
                 "2. Project: one row. Customer, Project code and Project name are required. Products and Sites are comma separated codes or names.",
                 f"3. {teggra_template.SHEET}: the frozen Teggra plan layout ({teggra_template.VERSION}). Do not change its headings.",
                 "Upload it under Smart Import > Project workbook. The preview checks every sheet and writes nothing; Create does it all in one go, or nothing."]:
        note.append([line])
    note.column_dimensions["A"].width = 130
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()
