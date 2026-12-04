"""Create master data from Excel: detect, map, validate, preview, create, undo.

There is ONE code path for masters: the Pydantic create schemas and models the manual Master Data forms use.
An Excel-created customer is therefore the same row, with the same rules, as one typed by hand.
"""
import re
import tempfile
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import row_to_dict, write_audit
from app.models import Customer, Department, Location, MasterImportBatch, Product, StatusConfig, User
from app.modules.excel_intel.catalog import EntityDef, FieldDef, _s
from app.modules.excel_intel.mapper import suggest_mappings
from app.modules.excel_intel.profiler import col_letter, norm_header, profile_sheet
from app.modules.excel_intel.reader import SheetGrid, check_upload, read_workbook
from app.schemas.master import CustomerCreate, DepartmentCreate, LocationCreate, ProductCreate, StatusConfigCreate

MAX_ISSUES = 400
MAX_ROWS_SHOWN = 500
CATEGORY_WORDS = {
    "not started": "not_started", "notstarted": "not_started", "todo": "not_started", "to do": "not_started", "open": "not_started", "planned": "not_started", "new": "not_started",
    "in progress": "in_progress", "inprogress": "in_progress", "wip": "in_progress", "ongoing": "in_progress", "started": "in_progress",
    "done": "done", "completed": "done", "complete": "done", "closed": "done", "finished": "done", "approved": "done",
    "blocked": "blocked", "on hold": "blocked", "hold": "blocked", "waiting": "blocked",
    "cancelled": "cancelled", "canceled": "cancelled", "dropped": "cancelled", "rejected": "cancelled",
}
YES, NO = {"yes", "y", "true", "1", "active", "enabled", "on"}, {"no", "n", "false", "0", "inactive", "disabled", "off"}
NOT_PEOPLE = {"erp", "plm", "wms", "mes", "finance", "plan", "planning", "ops", "operations", "logistics", "quality", "it", "hr", "wfx", "customer", "joint", "tba", "tbd", "na", "n/a", "-", "all", "team", "none", "nil", "internal", "external", "partner", "vendor"}


@dataclass(frozen=True)
class Spec:
    key: str
    label: str
    model: Any
    schema: Any
    fields: tuple
    order: int
    hints: tuple
    required: tuple


def _f(key, label, typ, req, *syn):
    return FieldDef(key, label, typ, req, _s(*syn))


SPECS: dict[str, Spec] = {
    "departments": Spec("departments", "Departments", Department, DepartmentCreate, (
        _f("code", "Code", "id", True, "code", "department code", "dept code", "team code"),
        _f("name", "Name", "text", True, "name", "department", "department name", "dept", "team", "team name"),
        _f("is_active", "Active", "category", False, "active", "is active", "status", "enabled"),
    ), 0, ("department", "dept", "team"), ("code", "name")),
    "customers": Spec("customers", "Customers", Customer, CustomerCreate, (
        _f("code", "Code", "id", True, "code", "customer code", "client code", "short name"),
        _f("name", "Name", "text", True, "name", "customer name", "customer", "client", "company", "company name"),
        _f("country", "Country", "category", False, "country", "region"),
        _f("contact_name", "Contact name", "text", False, "contact name", "contact person", "primary contact", "spoc"),
        _f("contact_email", "Contact email", "text", True, "contact email", "email", "e mail", "primary email", "contact mail", "email id", "mail id", "email address"),
        _f("is_active", "Active", "category", False, "active", "is active", "status", "enabled"),
    ), 1, ("customer", "client"), ("code", "name", "contact_email")),
    "products": Spec("products", "Products", Product, ProductCreate, (
        _f("code", "Code", "id", True, "code", "product code", "stream code"),
        _f("name", "Name", "text", True, "name", "product name", "product", "stream", "system"),
        _f("description", "Description", "long_text", False, "description", "details", "notes", "remarks"),
        _f("is_active", "Active", "category", False, "active", "is active", "status", "enabled"),
    ), 1, ("product", "stream"), ("code", "name")),
    "locations": Spec("locations", "Locations", Location, LocationCreate, (
        _f("code", "Code", "id", True, "code", "location code", "site code", "plant code"),
        _f("name", "Name", "text", True, "name", "location name", "location", "site", "site name", "plant", "place"),
        _f("country", "Country", "category", False, "country", "region"),
        _f("timezone", "Time zone", "text", False, "timezone", "time zone", "tz"),
        _f("is_active", "Active", "category", False, "active", "is active", "status", "enabled"),
    ), 1, ("location", "site", "plant"), ("code", "name")),
    "status_configs": Spec("status_configs", "Status words", StatusConfig, StatusConfigCreate, (
        _f("entity_type", "Applies to", "category", True, "entity", "entity type", "applies to", "record type"),
        _f("code", "Code", "id", True, "code", "status code"),
        _f("label", "Label", "text", True, "label", "status", "status name", "name"),
        _f("category", "Category", "category", True, "category", "status category", "state", "type"),
        _f("color", "Colour", "text", False, "color", "colour", "hex"),
        _f("sort_order", "Sort order", "number", False, "sort order", "order", "sequence", "sort"),
    ), 1, ("status",), ("entity_type", "code", "label", "category")),
}
ENTITY_DEFS = {k: EntityDef(k, s.label, s.fields) for k, s in SPECS.items()}


# --------------------------------------------------------------------------- small helpers
def _txt(v: Any) -> str:
    if v is None:
        return ""
    if hasattr(v, "isoformat") and not isinstance(v, str):
        return v.isoformat()[:10]
    s = str(v).replace(" ", " ").strip()
    return "" if s.lower() in ("#n/a", "n/a", "na", "-", "--", "nan", "none", "null") else s


def slug_code(name: str) -> str:
    s = re.sub(r"[^A-Za-z0-9]+", "-", name.upper()).strip("-")
    return s[:50]


def _bool(s: str) -> bool | None:
    t = s.strip().lower()
    return True if t in YES else False if t in NO else None


def natural_key(spec: Spec, rec: dict) -> str:
    if spec.key == "status_configs":
        return f"{(rec.get('entity_type') or '').strip().lower()}:{(rec.get('code') or '').strip().lower()}"
    return (rec.get("code") or "").strip().lower()


def existing_index(db: Session, spec: Spec) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for o in db.scalars(select(spec.model)):
        if spec.key == "status_configs":
            out[f"{o.entity_type.lower()}:{o.code.lower()}"] = o
        else:
            out[o.code.lower()] = o
    return out


# --------------------------------------------------------------------------- reading the workbook
def load_grids(filename: str, data: bytes) -> list[SheetGrid]:
    ext = check_upload(filename, data)
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / f"upload{ext}"
        p.write_bytes(data)
        return read_workbook(p, ext)


PLAN_SHEET_NAMES = ("project", "detailed project plan a", "detailed project plan-a")  # used by the project workbook, never master data
LINK_SHEET_NAMES = ("customer products", "customer product", "customer product links")


def classify(name: str, columns) -> tuple[str | None, float]:
    ln = norm_header(name)
    if ln in LINK_SHEET_NAMES or ln in PLAN_SHEET_NAMES:
        return None, 0.0  # handled separately: links between customers and products
    for k, s in SPECS.items():
        if any(h in ln for h in s.hints) and not (k == "status_configs" and "customer" in ln):
            best = _fit(columns, k)
            named = ln in (k, k.rstrip("s"), s.label.lower()) or ln.rstrip("s") in s.hints  # the sheet is simply called "Products"
            if best >= 0.5 or named:
                return k, max(best, 0.8)
    scores = {k: _fit(columns, k) for k in SPECS}
    k = max(scores, key=lambda x: scores[x])
    return (k, round(scores[k], 2)) if scores[k] >= 0.6 else (None, round(scores[k], 2))


def _fit(columns, key: str) -> float:
    spec = SPECS[key]
    sug = suggest_mappings(columns, ENTITY_DEFS[key])
    got = {s.target_field: s.score for s in sug if s.target_field}
    need = [got.get(f, 0.0) for f in spec.required]
    return sum(need) / len(need) if need else 0.0


# --------------------------------------------------------------------------- the analysis
def _derive_candidates(grids: list[SheetGrid]) -> dict[str, dict]:
    """Distinct products, locations, departments and people found inside a plan / tracker workbook."""
    prods: Counter = Counter(); locs: Counter = Counter(); deps: Counter = Counter(); ppl: Counter = Counter()
    for g in grids:
        if g.state != "visible":
            continue
        prof = profile_sheet(g)
        for c in prof.columns:
            hn = norm_header(c.header)
            vals = [_txt(g.rows[r][c.index]) for r in prof.data_rows if c.index < g.n_cols]
            vals = [v for v in vals if v]
            if c.group_label:
                prods[c.group_label.strip()] += 1
            elif hn in ("product", "products", "product name"):
                prods.update(vals)
            elif hn in ("location", "site", "project site", "plant"):
                locs.update(v for v in vals if not re.match(r"^(all|tba|tbd)\b", v.lower()))
            elif hn in ("department", "dept", "department team"):
                deps.update(v for v in vals if len(v) < 60)
            elif re.search(r"\b(owner|spoc|resource name|assigned to|assignee|responsible person|tested by|tester|consultant)\b", hn):
                for v in vals:
                    for part in re.split(r"\s*(?:\+|/|&|,|;|:|\n|\band\b)\s*", v):
                        p = part.strip()
                        if p and not re.search(r"\b(team|fin|ops|dev)$", p.lower()) and p.lower() not in NOT_PEOPLE and len(p) <= 50 and len(p.split()) <= 4 and not re.search(r"\d{3,}", p):
                            ppl[p] += 1
    return {"products": prods, "locations": locs, "departments": deps, "people": ppl}


def analyze(db: Session, filename: str, data: bytes, cfg: dict | None = None) -> dict[str, Any]:
    cfg = cfg or {}
    mode = cfg.get("mode", "masters")
    grids = load_grids(filename, data)
    works: list[dict] = []
    if mode == "derive":
        cand = _derive_candidates(grids)
        works.append({"name": "Products found", "entity": "products", "confidence": 1.0, "mappings": None, "fields": SPECS["products"].fields,
                      "records": [(i + 2, {"code": slug_code(n), "name": n}, [f"found in {c} column(s)"]) for i, (n, c) in enumerate(sorted(cand["products"].items()))]})
        works.append({"name": "Locations found", "entity": "locations", "confidence": 1.0, "mappings": None, "fields": SPECS["locations"].fields,
                      "records": [(i + 2, {"code": slug_code(n), "name": n}, [f"used {c} time(s)"]) for i, (n, c) in enumerate(sorted(cand["locations"].items()))]})
        works.append({"name": "Departments found", "entity": "departments", "confidence": 1.0, "mappings": None, "fields": SPECS["departments"].fields,
                      "records": [(i + 2, {"code": slug_code(n), "name": n}, [f"used {c} time(s)"]) for i, (n, c) in enumerate(sorted(cand["departments"].items()))]})
    else:
        sheet_cfg = cfg.get("sheets", {})
        for g in grids:
            sc = sheet_cfg.get(g.name, {})
            if g.state != "visible" or sc.get("enabled") is False:
                continue
            prof = profile_sheet(g)
            if not prof.data_rows:
                continue
            if "entity" in sc:
                ent, conf = (sc["entity"] or None), 1.0
            else:
                ent, conf = classify(g.name, prof.columns)
            work: dict[str, Any] = {"name": g.name, "entity": ent, "confidence": conf, "mappings": None, "fields": SPECS[ent].fields if ent else (), "records": [], "problems": []}
            if ent:
                sug = suggest_mappings(prof.columns, ENTITY_DEFS[ent])
                chosen: dict[int, str | None] = {s.column_index: (s.target_field if s.level in ("high", "medium") else None) for s in sug}
                for k, v in (sc.get("mapping") or {}).items():
                    chosen[int(k)] = v or None
                lv = {s.column_index: s for s in sug}
                work["mappings"] = [{"index": c.index, "letter": col_letter(c.index + 1), "header": c.header, "field": chosen.get(c.index),
                                     "level": lv[c.index].level if lv.get(c.index) and lv[c.index].target_field == chosen.get(c.index) else ("manual" if chosen.get(c.index) else "none"),
                                     "samples": [_txt(g.rows[r][c.index]) for r in prof.data_rows[:3]]} for c in prof.columns]
                counts = Counter(f for f in chosen.values() if f)
                for f, n in counts.items():
                    if n > 1:
                        work["problems"].append(f"Two columns are mapped to '{f}'. Map each field once.")
                mapped = set(counts)
                for req in SPECS[ent].required:
                    if req not in mapped and not (req == "code" and "name" in mapped):
                        lab = next(x.label for x in SPECS[ent].fields if x.key == req)
                        work["problems"].append(f"Required field '{lab}' is not mapped to any column.")
                for r in prof.data_rows:
                    row = g.rows[r]
                    rec = {f: _txt(row[ci]) for ci, f in chosen.items() if f and ci < len(row)}
                    if any(rec.values()):
                        work["records"].append((r + 1, rec, []))
            works.append(work)
    return _validate_all(db, works, cfg, mode)


def _validate_all(db: Session, works: list[dict], cfg: dict, mode: str) -> dict[str, Any]:
    policy = cfg.get("duplicates", "skip")
    exclude = {k: set(v) for k, v in (cfg.get("exclude") or {}).items()}
    existing = {k: existing_index(db, s) for k, s in SPECS.items()}
    out_sheets = []
    issues: list[dict] = []
    totals = Counter()
    blocking: list[str] = []

    def add_issue(sheet, row, field, sev, code, msg):
        totals[sev] += 1
        if len(issues) < MAX_ISSUES:
            issues.append({"sheet": sheet, "row": row, "field": field, "severity": sev, "code": code, "message": msg})

    for w in works:
        ent = w["entity"]
        res = {"name": w["name"], "entity": ent, "entity_label": SPECS[ent].label if ent else None, "confidence": w["confidence"],
               "mappings": w["mappings"], "fields": [{"key": f.key, "label": f.label, "required": f.required} for f in w["fields"]],
               "problems": list(w.get("problems", [])), "rows": [], "summary": Counter(), "total_rows": len(w["records"])}
        if not ent:
            res["note"] = ("Links between customers and products: applied after the masters are created (rows naming an unknown customer or product are skipped)."
                           if norm_header(w["name"]) in LINK_SHEET_NAMES else "Not recognised as master data, so it is left out. Choose what it contains to include it.")
            out_sheets.append(_finish(res)); continue
        spec = SPECS[ent]
        seen: dict[str, int] = {}
        for rownum, rec, notes in w["records"]:
            row = {"row": rownum, "values": {}, "key": "", "action": "create", "messages": list(notes)}
            rec = dict(rec)
            # code can be derived from the name
            if "code" in {f.key for f in spec.fields} and not rec.get("code") and rec.get("name"):
                rec["code"] = slug_code(rec["name"])
                row["messages"].append("Code was empty; generated from the name.")
                add_issue(w["name"], rownum, "code", "info", "code_generated", f"Code generated from name: {rec['code']}")
            payload: dict[str, Any] = {}
            bad = False
            for f in spec.fields:
                v = rec.get(f.key, "")
                if f.key == "is_active":
                    if v:
                        b = _bool(v)
                        if b is None:
                            add_issue(w["name"], rownum, f.key, "warning", "bad_active", f"'{v}' is not Yes/No; treated as Active")
                        payload["is_active"] = True if b is None else b
                    continue
                if f.key == "department":
                    continue
                if f.key == "category" and ent == "status_configs" and v:
                    c = CATEGORY_WORDS.get(v.strip().lower().replace("_", " ").replace("-", " "))
                    if not c:
                        add_issue(w["name"], rownum, f.key, "error", "bad_category", f"'{v}' is not a status category (not started, in progress, done, blocked, cancelled)")
                        bad = True
                    v = c or v
                if f.key == "sort_order":
                    try:
                        payload["sort_order"] = int(float(v)) if v else 0
                    except ValueError:
                        add_issue(w["name"], rownum, f.key, "warning", "bad_number", f"'{v}' is not a number; used 0")
                    continue
                if v != "":
                    payload[f.key] = v
            key = natural_key(spec, {**rec, **payload})
            row["key"] = key
            try:
                spec.schema(**{k: v for k, v in payload.items()})
            except ValidationError as e:
                for er in e.errors():
                    loc = str(er["loc"][0]) if er["loc"] else ""
                    msg = er["msg"].replace("String should", "Value should")
                    add_issue(w["name"], rownum, loc, "error", "invalid", f"{loc}: {msg}" if loc else msg)
                    row["messages"].append(f"{loc}: {msg}")
                bad = True
            if not key:
                add_issue(w["name"], rownum, "", "error", "no_key", "Row has no code, name or email to identify it")
                bad = True
            row["values"] = payload
            if bad:
                row["action"] = "rejected"
            elif key in exclude.get(ent, set()):
                row["action"] = "skip"; row["messages"].append("Left out by you.")
            elif key in seen:
                row["action"] = "skip"
                add_issue(w["name"], rownum, "", "warning", "duplicate_in_file", f"Same record as row {seen[key]} in this file; this row is skipped")
                row["messages"].append(f"Duplicate of row {seen[key]}.")
            elif key in existing[ent]:
                cur = existing[ent][key]
                changed = {k: v for k, v in payload.items() if getattr(cur, k, None) != v and k not in ("department", "code", "entity_type")}
                if policy == "update" and changed:
                    row["action"] = "update"; row["messages"].append("Will update: " + ", ".join(sorted(changed)))
                else:
                    row["action"] = "skip"
                    add_issue(w["name"], rownum, "", "info", "exists", "Already exists" + ("; nothing to change" if policy == "update" else "; skipped (duplicates set to skip)"))
                    row["messages"].append("Already exists.")
            if key and row["action"] != "rejected":
                seen.setdefault(key, rownum)
            res["summary"][row["action"]] += 1
            if len(res["rows"]) < MAX_ROWS_SHOWN:
                res["rows"].append(row)
            res.setdefault("_all", []).append(row)
        out_sheets.append(_finish(res))
        for p in res["problems"]:
            blocking.append(f"{w['name']}: {p}")
    rejected = sum(s["summary"].get("rejected", 0) for s in out_sheets)
    can = not blocking and any(s["summary"].get("create", 0) or s["summary"].get("update", 0) for s in out_sheets)
    return {"mode": mode, "sheets": out_sheets, "issues": issues, "issue_counts": dict(totals), "blocking": blocking, "rejected": rejected,
            "can_commit": can, "duplicates": policy, "entities": [{"key": k, "label": s.label} for k, s in SPECS.items()]}


def _finish(res: dict) -> dict:
    res["summary"] = {k: res["summary"].get(k, 0) for k in ("create", "update", "skip", "rejected")}
    return res


# --------------------------------------------------------------------------- creating
def _rows_for(sheet: dict) -> list[dict]:
    return sheet.pop("_all", sheet["rows"])


def commit(db: Session, user: User, filename: str, data: bytes, cfg: dict) -> dict[str, Any]:
    """Re-reads and re-validates the file (never trusts a client preview), then creates everything in one transaction."""
    report = analyze(db, filename, data, cfg)
    if report["blocking"]:
        raise ValueError("Problems remain: " + "; ".join(report["blocking"][:3]))
    if report["rejected"] and not cfg.get("confirm_rejected"):
        raise ValueError(f"{report['rejected']} row(s) are rejected and will not be imported. Confirm to continue without them.")
    sheets = sorted([s for s in report["sheets"] if s["entity"]], key=lambda s: SPECS[s["entity"]].order)
    if user.role.code != "super_admin" and any(s["entity"] == "status_configs" and any(r["action"] in ("create", "update") for r in s.get("_all", s["rows"])) for s in sheets):
        raise ValueError("Only the Super Admin can change status words. Remove the Status words sheet, or ask the Super Admin.")
    created: dict[str, list[str]] = defaultdict(list)
    updated: dict[str, dict] = defaultdict(dict)
    counts: Counter = Counter()
    for s in sheets:
        spec = SPECS[s["entity"]]
        existing = existing_index(db, spec)
        for row in s.get("_all", s["rows"]):
            if row["action"] not in ("create", "update"):
                continue
            vals = {k: v for k, v in row["values"].items() if not (row["action"] == "update" and k in ("code", "entity_type"))}
            if row["action"] == "create":
                obj = spec.model(**vals)
                db.add(obj)
                try:
                    db.flush()
                except IntegrityError as e:
                    db.rollback()
                    raise ValueError(f"{spec.label}: row {row['row']} clashes with an existing record ({e.orig})") from e
                write_audit(db, user, "create", spec.key.rstrip("s") if spec.key != "status_configs" else "status_config", obj.id, after=row_to_dict(obj))
                created[spec.key].append(str(obj.id))
                counts[f"{spec.key} created"] += 1
                if cfg.get("draft") and spec.key in ("customers", "products", "locations", "departments"):  # saved as drafts: reviewed and approved under Masters, Drafts
                    from app.core.master_rules import set_status

                    set_status(obj, "DRAFT")
                    counts[f"{spec.key} saved as drafts"] += 1
            else:
                obj = existing[row["key"]]
                before = {k: getattr(obj, k) for k in vals}
                for k, v in vals.items():
                    setattr(obj, k, v)
                db.flush()
                write_audit(db, user, "update", spec.key.rstrip("s") if spec.key != "status_configs" else "status_config", obj.id, before=before, after=vals)
                updated[spec.key][str(obj.id)] = {k: (v if isinstance(v, (str, int, bool, type(None))) else str(v)) for k, v in before.items()}
                counts[f"{spec.key} updated"] += 1
    linked, link_skipped = _apply_customer_products(db, user, data, filename)
    if linked:
        counts["customer-product links created"] += linked
    summary = {"counts": dict(counts), "link_rows_skipped": link_skipped, "skipped": sum(s["summary"]["skip"] for s in sheets), "rejected": report["rejected"]}
    batch = MasterImportBatch(filename=filename[:300], mode=report["mode"], created_by=user.id, summary=summary, created=dict(created), updated=dict(updated))
    db.add(batch)
    db.flush()
    write_audit(db, user, "master_import", "master_import_batch", batch.id, after={"filename": filename, **summary})
    db.commit()
    return {"batch_id": str(batch.id), **summary}


def _apply_customer_products(db: Session, user: User, data: bytes, filename: str) -> tuple[int, int]:
    """Create the customer-product links named on a 'Customer products' sheet (Customer code, Product code). Returns (created, skipped)."""
    from app.models import CustomerProduct

    grid = next((g for g in load_grids(filename, data) if norm_header(g.name) in LINK_SHEET_NAMES), None)
    if grid is None or grid.n_rows < 2:
        return 0, 0
    cust = {c.code.lower(): c.id for c in db.scalars(select(Customer))}
    cust.update({c.name.lower(): c.id for c in db.scalars(select(Customer))})
    prod = {p.code.lower(): p.id for p in db.scalars(select(Product))}
    prod.update({p.name.lower(): p.id for p in db.scalars(select(Product))})
    have = {(x.customer_id, x.product_id) for x in db.scalars(select(CustomerProduct))}
    made = skipped = 0
    for row in grid.rows[1:]:
        a, b = (str(row[0]).strip().lower() if row and row[0] is not None else ""), (str(row[1]).strip().lower() if len(row) > 1 and row[1] is not None else "")
        if not a and not b:
            continue
        cid, pid = cust.get(a), prod.get(b)
        if cid is None or pid is None:
            skipped += 1; continue
        if (cid, pid) in have:
            continue
        db.add(CustomerProduct(customer_id=cid, product_id=pid)); have.add((cid, pid)); made += 1
    if made:
        write_audit(db, user, "create", "customer_product", None, after={"links": made})
    return made, skipped


def rollback(db: Session, user: User, batch: MasterImportBatch) -> dict[str, Any]:
    if batch.status != "committed":
        raise ValueError("This import was already rolled back")
    removed: Counter = Counter(); kept: Counter = Counter(); restored: Counter = Counter()
    for key in sorted(batch.created or {}, key=lambda k: -SPECS[k].order):
        spec = SPECS[key]
        for sid in reversed(batch.created[key]):
            obj = db.get(spec.model, uuid.UUID(sid))
            if obj is None:
                continue
            try:
                with db.begin_nested():
                    db.delete(obj)
                    db.flush()
                write_audit(db, user, "delete", key, sid, before={"reason": f"master import {batch.id} rolled back"})
                removed[key] += 1
            except IntegrityError:
                kept[key] += 1  # already used by a project or a record: never break data to undo an import
    for key, items in (batch.updated or {}).items():
        spec = SPECS[key]
        for sid, before in items.items():
            obj = db.get(spec.model, uuid.UUID(sid))
            if obj is not None:
                for k, v in before.items():
                    setattr(obj, k, v)
                restored[key] += 1
    from app.db.base import utcnow
    batch.status = "rolled_back"
    batch.rolled_back_at = utcnow()
    write_audit(db, user, "master_import_rollback", "master_import_batch", batch.id, after={"removed": dict(removed), "kept_in_use": dict(kept)})
    db.commit()
    return {"removed": dict(removed), "kept_because_in_use": dict(kept), "restored": dict(restored)}


# --------------------------------------------------------------------------- template
def template_xlsx() -> bytes:
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook(); wb.remove(wb.active)
    examples = {
        "Customers": (["Code", "Name", "Country", "Contact name", "Contact email", "Active"], [["AURORA", "Aurora Apparel Pvt Ltd", "India", "Ravi Mehta", "ravi.mehta@aurora.example", "Yes"]]),
        "Products": (["Code", "Name", "Description", "Active"], [["PLM", "PLM", "Product lifecycle management", "Yes"], ["ERP", "ERP", "Enterprise resource planning", "Yes"]]),
        "Locations": (["Code", "Name", "Country", "Time zone", "Active"], [["HQ-MUM", "Aurora HQ - Mumbai", "India", "Asia/Kolkata", "Yes"]]),
        "Departments": (["Code", "Name", "Active"], [["MERCH", "Merchandising", "Yes"], ["QUAL", "Quality", "Yes"]]),
        "Status words": (["Applies to", "Code", "Label", "Category", "Colour", "Sort order"], [["work_item", "in_review", "In Review", "in progress", "#d97706", 5]]),
    }
    head = PatternFill("solid", fgColor="1E2A78")
    for name, (cols, rows) in examples.items():
        ws = wb.create_sheet(name)
        ws.append(cols)
        for r in rows:
            ws.append(r)
        for c in ws[1]:
            c.fill, c.font, c.alignment = head, Font(bold=True, color="FFFFFF"), Alignment(wrap_text=True)
        for i in range(1, len(cols) + 1):
            ws.column_dimensions[chr(64 + i)].width = 24
    note = wb.create_sheet("Read me")
    for line in ["WFX Flow: master data template", "", "Keep the heading row. Delete the example rows and type yours.", "Code: letters, numbers, - _ . only (no spaces). If you leave Code empty it is made from the Name.",
                 "Active: Yes or No (empty means Yes).", "Customers: Contact email is required and must be a valid email address.",
                 "Status category: not started, in progress, done, blocked or cancelled.", "Delete any sheet you do not need."]:
        note.append([line])
    note.column_dimensions["A"].width = 100
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


EXPORT_SHEETS = ("customers", "products", "locations", "departments", "status_configs", "customer_products")


def export_xlsx(db: Session, entities: list[str] | None = None) -> bytes:
    """The masters as a workbook in the SAME layout as the template, so it can be edited and imported again."""
    import io
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from sqlalchemy import select
    from app.models import CustomerProduct

    want = [e for e in EXPORT_SHEETS if not entities or e in entities]
    yn = lambda b: "Yes" if b else "No"  # noqa: E731
    depts = {d.id: d.name for d in db.scalars(select(Department))}
    custs = {c.id: c for c in db.scalars(select(Customer))}
    prods = {p.id: p for p in db.scalars(select(Product))}
    sheets: dict[str, tuple[list[str], list[list]]] = {}
    if "customers" in want:
        sheets["Customers"] = (["Code", "Name", "Country", "Contact name", "Contact email", "Active"], [[c.code, c.name, c.country, c.contact_name, c.contact_email, yn(c.is_active)] for c in sorted(custs.values(), key=lambda c: c.code)])
    if "products" in want:
        sheets["Products"] = (["Code", "Name", "Description", "Active"], [[p.code, p.name, p.description, yn(p.is_active)] for p in sorted(prods.values(), key=lambda p: p.code)])
    if "locations" in want:
        sheets["Locations"] = (["Code", "Name", "Country", "Time zone", "Active"], [[l.code, l.name, l.country, l.timezone, yn(l.is_active)] for l in db.scalars(select(Location).order_by(Location.code))])
    if "departments" in want:
        sheets["Departments"] = (["Code", "Name", "Active"], [[d.code, d.name, yn(d.is_active)] for d in db.scalars(select(Department).order_by(Department.code))])
    if "status_configs" in want:
        sheets["Status words"] = (["Applies to", "Code", "Label", "Category", "Colour", "Sort order"], [[s.entity_type, s.code, s.label, (s.category or "").replace("_", " "), s.color, s.sort_order] for s in db.scalars(select(StatusConfig).order_by(StatusConfig.entity_type, StatusConfig.sort_order))])
    if "customer_products" in want:
        links = db.scalars(select(CustomerProduct)).all()
        sheets["Customer products"] = (["Customer code", "Product code"], sorted([[custs[l.customer_id].code, prods[l.product_id].code] for l in links if l.customer_id in custs and l.product_id in prods]))
    wb = Workbook(); wb.remove(wb.active)
    head = PatternFill("solid", fgColor="1E2A78")
    for name, (cols, rows) in sheets.items():
        ws = wb.create_sheet(name)
        ws.append(cols)
        for r in rows:
            ws.append(r)
        for c in ws[1]:
            c.fill, c.font, c.alignment = head, Font(bold=True, color="FFFFFF"), Alignment(wrap_text=True)
        ws.freeze_panes = "A2"
        for i in range(1, len(cols) + 1):
            ws.column_dimensions[chr(64 + i)].width = 26
    buf = io.BytesIO(); wb.save(buf)
    return buf.getvalue()


def public(report: dict) -> dict:
    """The preview as sent to the browser: no internal row lists."""
    for sh in report["sheets"]:
        sh.pop("_all", None)
    return report
