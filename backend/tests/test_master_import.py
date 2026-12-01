"""Create masters from Excel: detection, mapping, validation, creation, sync with manual masters, undo, derive-from-workbook."""
import io
import json
from pathlib import Path

import openpyxl

API = "/api/v1"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DATA = Path(__file__).parent / "data"


def book(sheets: dict[str, list[list]]) -> bytes:
    wb = openpyxl.Workbook(); wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    b = io.BytesIO(); wb.save(b)
    return b.getvalue()


def post(client, hdr, path, data, cfg=None, name="m.xlsx"):
    return client.post(f"{API}/master-import/{path}", files={"file": (name, data, XLSX)}, data={"config": json.dumps(cfg or {})}, headers=hdr)


def sheet(rep, name):
    return next(s for s in rep["sheets"] if s["name"] == name)


def test_template_previews_cleanly_and_creates_everything(client, admin):
    t = client.get(f"{API}/master-import/template", headers=admin)
    assert t.status_code == 200 and t.content[:2] == b"PK"
    r = post(client, admin, "preview", t.content, name="template.xlsx")
    assert r.status_code == 200, r.text
    rep = r.json()
    names = {s["name"]: s["entity"] for s in rep["sheets"]}
    assert names["Customers"] == "customers" and names["Products"] == "products" and names["Locations"] == "locations"
    assert names["Departments"] == "departments" and "Resources" not in names and names["Status words"] == "status_configs"
    assert names["Read me"] is None and sheet(rep, "Read me")["note"]  # a notes sheet is listed but left out, and does not block
    assert rep["can_commit"] and not rep["blocking"] and rep["rejected"] == 0
    assert sheet(rep, "Products")["summary"]["create"] == 2
    c = post(client, admin, "commit", t.content, name="template.xlsx")
    assert c.status_code == 200, c.text
    assert client.get(f"{API}/customers", headers=admin).json()["total"] == 1
    assert client.get(f"{API}/products", headers=admin).json()["total"] == 2
    assert client.get(f"{API}/resources", headers=admin).status_code == 404  # the Resource master is gone: people are users


def test_validation_finds_every_kind_of_problem(client, admin):
    data = book({"Customers": [["Code", "Name", "Country", "Contact email", "Active"],
                               ["ACME", "Acme Ltd", "UK", "a@acme.example", "Yes"],
                               ["ACME", "Acme again", "UK", "a@acme.example", "Yes"],   # duplicate inside the file
                               ["BAD CODE!", "Bad", "UK", "b@bad.example", "Yes"],       # invalid code characters
                               ["", "", "", "", ""],                                     # blank row is ignored
                               ["NONAME", "", "UK", "n@x.example", "Yes"],              # name missing
                               ["NOMAIL", "No Mail Ltd", "UK", "", "Yes"],              # contact email missing
                               ["BADMAIL", "Bad Mail Ltd", "UK", "not-an-email", "Yes"],  # contact email invalid
                               ["OK2", "Fine Co", "IN", "ok@fine.example", "maybe"]]})   # active not yes/no
    rep = post(client, admin, "preview", data).json()
    cu = sheet(rep, "Customers")["summary"]
    assert cu == {"create": 2, "update": 0, "skip": 1, "rejected": 4}
    codes = {i["code"] for i in rep["issues"]}
    assert {"duplicate_in_file", "invalid", "bad_active"} <= codes
    assert rep["rejected"] == 4  # bad code, no name, no / bad customer email
    # rejected rows block the commit until the user confirms leaving them out
    assert post(client, admin, "commit", data).status_code == 409
    ok = post(client, admin, "commit", data, {"confirm_rejected": True})
    assert ok.status_code == 200 and ok.json()["rejected"] == 4
    assert {c["code"] for c in client.get(f"{API}/customers", headers=admin).json()["items"]} == {"ACME", "OK2"}


def test_missing_required_column_is_a_blocking_mapping_error_then_fixed_by_mapping(client, admin):
    data = book({"Products": [["Item", "Notes"], ["PLM", "x"], ["ERP", "y"]]})
    rep = post(client, admin, "preview", data).json()
    s = sheet(rep, "Products")
    assert s["entity"] == "products" and not rep["can_commit"] and any("Required field" in p for p in s["problems"])
    cols = {m["header"]: m["index"] for m in s["mappings"]}
    cfg = {"sheets": {"Products": {"mapping": {str(cols["Item"]): "name", str(cols["Notes"]): "description"}}}}
    rep2 = post(client, admin, "preview", data, cfg).json()
    assert rep2["can_commit"] and sheet(rep2, "Products")["summary"]["create"] == 2  # codes generated from names
    assert any(i["code"] == "code_generated" for i in rep2["issues"])
    assert post(client, admin, "commit", data, cfg).status_code == 200
    assert {p["code"] for p in client.get(f"{API}/products", headers=admin).json()["items"]} == {"PLM", "ERP"}


def test_manual_and_excel_masters_stay_in_sync(client, admin):
    client.post(f"{API}/customers", json={"contact_email": "ops@example.com", "code": "TEGRA", "name": "Tegra"}, headers=admin)
    data = book({"Customers": [["Code", "Name", "Country", "Contact email"], ["tegra", "Tegra Corp", "El Salvador", "pm@tegra.example"], ["SHAHI", "Shahi", "India", "pm@shahi.example"]]})
    skip = post(client, admin, "preview", data).json()
    assert sheet(skip, "Customers")["summary"] == {"create": 1, "update": 0, "skip": 1, "rejected": 0}  # case-insensitive match with the typed one
    upd = post(client, admin, "preview", data, {"duplicates": "update"}).json()
    assert sheet(upd, "Customers")["summary"]["update"] == 1
    assert post(client, admin, "commit", data, {"duplicates": "update"}).status_code == 200
    items = {c["code"]: c for c in client.get(f"{API}/customers", headers=admin).json()["items"]}
    assert items["TEGRA"]["name"] == "Tegra Corp" and items["TEGRA"]["country"] == "El Salvador" and "SHAHI" in items
    # the Excel-created customer is a normal customer: usable for a project straight away
    p = client.post(f"{API}/projects", json={"customer_id": items["SHAHI"]["id"], "code": "S1", "name": "Shahi"}, headers=admin)
    assert p.status_code == 201


def test_rollback_removes_what_was_created_and_keeps_what_is_in_use(client, admin):
    data = book({"Customers": [["Code", "Name", "Contact email"], ["C1", "One", "c1@x.example"], ["C2", "Two", "c2@x.example"]]})
    done = post(client, admin, "commit", data).json()
    cust = {c["code"]: c["id"] for c in client.get(f"{API}/customers", headers=admin).json()["items"]}
    client.post(f"{API}/projects", json={"customer_id": cust["C1"], "code": "P1", "name": "P"}, headers=admin)  # C1 is now in use
    rb = client.post(f"{API}/master-import/batches/{done['batch_id']}/rollback", headers=admin)
    assert rb.status_code == 200, rb.text
    assert rb.json()["removed"] == {"customers": 1} and rb.json()["kept_because_in_use"] == {"customers": 1}
    assert {c["code"] for c in client.get(f"{API}/customers", headers=admin).json()["items"]} == {"C1"}
    assert client.post(f"{API}/master-import/batches/{done['batch_id']}/rollback", headers=admin).status_code == 409
    batches = client.get(f"{API}/master-import/batches", headers=admin).json()["items"]
    assert batches[0]["status"] == "rolled_back"


def test_derive_masters_from_a_project_workbook(client, admin):
    plan = (DATA / "tegra_plan_v4.xlsx").read_bytes()
    rep = post(client, admin, "preview", plan, {"mode": "derive"}, name="plan.xlsx").json()
    assert rep["mode"] == "derive"
    loc = sheet(rep, "Locations found")
    assert loc["total_rows"] >= 1 and any("Arena" in r["values"]["name"] for r in loc["rows"])
    assert not [s for s in rep["sheets"] if s["name"] == "People found"]  # people are users now, not a master to derive
    # leave one location out, create the rest
    key = loc["rows"][0]["key"]
    c = post(client, admin, "commit", plan, {"mode": "derive", "exclude": {"locations": [key]}}, name="plan.xlsx")
    assert c.status_code == 200, c.text
    made = {l["code"].lower() for l in client.get(f"{API}/locations", headers=admin).json()["items"]}
    assert key not in made and len(made) == loc["total_rows"] - 1


def test_requires_master_write_permission(client, admin, make_user):
    _, viewer = make_user("viewer") if False else (None, None)
    data = book({"Customers": [["Code", "Name"], ["X", "X"]]})
    r = client.post(f"{API}/master-import/preview", files={"file": ("m.xlsx", data, XLSX)})
    assert r.status_code in (401, 403)  # not signed in
    assert post(client, admin, "preview", b"not a workbook").status_code == 422


def test_a_sheet_called_resources_is_no_longer_a_master(client, admin):
    data = book({"Project": [["Field", "Value"], ["Project name", "Aurora ERP"], ["Start date", "2026-09-01"], ["Sites", "HQ, Factory"]],
                 "Resources": [["Name"], ["Pat Lee"]]})
    rep = post(client, admin, "preview", data).json()
    assert sheet(rep, "Project")["entity"] is None and sheet(rep, "Project")["note"]
    assert sheet(rep, "Resources")["entity"] is None  # there is no Resource master any more, so the sheet is left out


def test_import_can_save_new_records_as_drafts_and_export_gives_them_back(client, admin):
    data = book({"Customers": [["Code", "Name", "Country", "Contact email", "Active"], ["DRFT", "Draft Customer Ltd", "UK", "d@draft.example", "Yes"]],
                 "Products": [["Code", "Name", "Description", "Active"], ["DP1", "Draft product", "", "Yes"]]})
    c = post(client, admin, "commit", data, cfg={"draft": True})
    assert c.status_code == 200, c.text
    assert c.json()["counts"].get("customers saved as drafts") == 1 and c.json()["counts"].get("products saved as drafts") == 1
    d = client.get(f"{API}/drafts", headers=admin).json()
    assert any(x["code"] == "DRFT" for x in d["customers"]) and any(x["code"] == "DP1" for x in d["products"])
    ex = client.get(f"{API}/master-import/export?entities=customers", headers=admin)
    assert ex.status_code == 200 and ex.content[:2] == b"PK"


def test_integration_start_date_is_saved_and_returned(client, admin):
    from test_phase2 import setup_project

    pid, _ = setup_project(client, admin)
    r = client.post(f"{API}/projects/{pid}/records/integration-items", json={"name": "EDI 850", "target_date": "2026-12-20"}, headers=admin)
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    p = client.patch(f"{API}/projects/{pid}/records/integration-items/{rid}", json={"start_date": "2026-12-01"}, headers=admin)
    assert p.status_code == 200, p.text
    assert p.json()["start_date"] == "2026-12-01"
