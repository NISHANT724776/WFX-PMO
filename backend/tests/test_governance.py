"""Project stage, grace days (allowed / used / remaining), the detailed view, RACI and customer-product links."""
from datetime import datetime

from tests.test_insights import _project
from tests.test_master_import import API


def test_stage_at_creation_and_history(client, admin):
    cust = client.post(f"{API}/customers", json={"contact_email": "ops@example.com", "code": "S", "name": "S"}, headers=admin).json()
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "code": "ST", "name": "S", "current_stage": "Requirements"}, headers=admin).json()
    assert p["current_stage"] == "Requirements"
    assert client.put(f"{API}/projects/{p['id']}/stage", json={"stage": "Build", "note": "kick-off done"}, headers=admin).status_code == 200
    s = client.get(f"{API}/projects/{p['id']}/stage", headers=admin).json()
    assert s["current"] == "Build" and [h["stage"] for h in s["history"]] == ["Build", "Requirements"]
    assert client.get(f"{API}/projects/{p['id']}", headers=admin).json()["current_stage"] == "Build"


def test_grace_used_remaining_and_state_with_overrides(client, admin):
    proj = _project(client, admin, "GR", [["Build", "Late", datetime(2026, 1, 5), datetime(2026, 1, 10), "WFX"],
                                          ["Build", "Soon", datetime(2026, 2, 1), datetime(2026, 2, 3), "WFX"],
                                          ["Test", "Fine", datetime(2026, 3, 1), datetime(2026, 3, 30), "WFX"]])
    client.patch(f"{API}/projects/{proj['id']}", json={"delay_grace_days": 5}, headers=admin)
    q = "?as_of=2026-02-01"
    d = client.get(f"{API}/projects/{proj['id']}/detailed{q}", headers=admin).json()
    rows = {r["title"]: r for r in d["rows"]}
    assert rows["Late"]["grace_allowed"] == 5 and rows["Late"]["grace_used"] == 22 and rows["Late"]["grace_state"] == "delayed" and rows["Late"]["grace_over_by"] == 17
    assert rows["Soon"]["grace_state"] == "approaching" and rows["Soon"]["grace_used"] == 0  # due in 2 days
    assert rows["Fine"]["grace_state"] == "on_track" and rows["Fine"]["grace_remaining"] == 5
    assert d["summary"] == {"on_track": 1, "approaching": 1, "delayed": 1, "no_date": 0, "total": 3}
    # a phase override changes the allowance; so does a task override, and the dashboards agree
    phases = {x["stage"]: x for x in d["stages"]}
    assert phases["Build"]["delayed"] == 1
    items = client.get(f"{API}/projects/{proj['id']}/work-items?size=50", headers=admin).json()["items"]
    late = next(w for w in items if w["title"] == "Late")
    r = client.put(f"{API}/projects/{proj['id']}/grace", json={"work_item_id": late["id"], "grace_days": 30, "delay_reason": "Customer approval pending"}, headers=admin)
    assert r.status_code == 200
    d2 = client.get(f"{API}/projects/{proj['id']}/detailed{q}", headers=admin).json()
    late2 = next(r for r in d2["rows"] if r["title"] == "Late")
    assert late2["grace_allowed"] == 30 and late2["grace_state"] == "approaching" and late2["reason"] == "Customer approval pending"
    assert client.get(f"{API}/insights/projects/{proj['id']}{q}", headers=admin).json()["health"]["delayed"] == 0  # the dashboards use the same allowance
    assert client.put(f"{API}/projects/{proj['id']}/grace", json={"grace_days": 3}, headers=admin).status_code == 422


def test_raci_rules(client, admin):
    proj = _project(client, admin, "RC", [["Build", "A", datetime(2026, 1, 1), datetime(2026, 1, 10), "WFX"]])
    pid = proj["id"]
    asha = client.post(f"{API}/users", json={"email": "asha@x.example", "full_name": "Asha K", "password": "Some-Long-Password-1", "account_type": "internal", "role_code": "developer"}, headers=admin).json()
    put = lambda body: client.put(f"{API}/projects/{pid}/raci", json=body, headers=admin)  # noqa: E731
    assert put({"subject_type": "project", "role": "A", "user_id": asha["id"]}).status_code == 201
    assert put({"subject_type": "project", "role": "R", "person_name": "Sam Lee"}).status_code == 201
    assert put({"subject_type": "project", "role": "R", "person_name": "sam lee"}).status_code == 409   # same person, same role
    assert put({"subject_type": "project", "role": "A", "person_name": "Other"}).status_code == 409      # only one accountable
    assert put({"subject_type": "project", "role": "X", "person_name": "Z"}).status_code == 422
    assert put({"subject_type": "phase", "subject_id": "00000000-0000-0000-0000-000000000001", "role": "C", "person_name": "Z"}).status_code == 404
    g = client.get(f"{API}/projects/{pid}/raci", headers=admin).json()
    assert {(a["role"], a["person"]) for a in g["assignments"]} == {("A", "Asha K"), ("R", "Sam Lee")}
    assert any(s["type"] == "phase" for s in g["subjects"]) and "phase:" + next(s["id"] for s in g["subjects"] if s["type"] == "phase") in g["no_accountable"]
    assert client.delete(f"{API}/projects/{pid}/raci/{g['assignments'][0]['id']}", headers=admin).status_code == 204


def test_customer_products_and_warning(client, admin):
    c = client.post(f"{API}/customers", json={"contact_email": "ops@example.com", "code": "CP", "name": "CP"}, headers=admin).json()
    a = client.post(f"{API}/products", json={"code": "PA", "name": "A"}, headers=admin).json()
    b = client.post(f"{API}/products", json={"code": "PB", "name": "B"}, headers=admin).json()
    assert client.post(f"{API}/customers/{c['id']}/products", json={"ids": [a["id"]]}, headers=admin).status_code == 201
    assert [x["code"] for x in client.get(f"{API}/customers/{c['id']}/products", headers=admin).json()["items"]] == ["PA"]
    assert client.post(f"{API}/customers/{c['id']}/products", json={"ids": ["00000000-0000-0000-0000-000000000009"]}, headers=admin).status_code == 422
    p = client.post(f"{API}/projects", json={"customer_id": c["id"], "code": "CPP", "name": "x"}, headers=admin).json()
    assert client.post(f"{API}/projects/{p['id']}/products", json={"product_id": a["id"]}, headers=admin).status_code == 201
    odd = client.post(f"{API}/projects/{p['id']}/products", json={"product_id": b["id"]}, headers=admin)
    assert odd.status_code == 422 and "not mapped" in str(odd.json()["detail"])  # phase 7: a project can only use products mapped to its customer (it used to warn)


def test_master_export_round_trips_and_links_customer_products(client, admin):
    import io

    import openpyxl

    from tests.test_master_import import post, sheet

    c = client.post(f"{API}/customers", json={"contact_email": "ops@example.com", "code": "RT", "name": "Round Trip", "country": "UK"}, headers=admin).json()
    pr = client.post(f"{API}/products", json={"code": "ERP", "name": "ERP"}, headers=admin).json()
    client.post(f"{API}/customers/{c['id']}/products", json={"ids": [pr["id"]]}, headers=admin)
    x = client.get(f"{API}/master-import/export", headers=admin)
    assert x.status_code == 200 and x.content[:2] == b"PK"
    wb = openpyxl.load_workbook(io.BytesIO(x.content))
    assert {"Customers", "Products", "Customer products"} <= set(wb.sheetnames)
    assert [list(r) for r in wb["Customer products"].iter_rows(values_only=True)] == [["Customer code", "Product code"], ["RT", "ERP"]]
    one = openpyxl.load_workbook(io.BytesIO(client.get(f"{API}/master-import/export?entities=products", headers=admin).content))
    assert one.sheetnames == ["Products"]
    assert client.get(f"{API}/master-import/export?entities=nope", headers=admin).status_code == 422
    # edit-and-import: add a customer + link in a file, the link sheet is applied after the masters
    from tests.test_master_import import book
    data = book({"Customers": [["Code", "Name", "Contact email"], ["NEW", "New Co", "pm@new.example"]], "Customer products": [["Customer code", "Product code"], ["NEW", "ERP"], ["GHOST", "ERP"]]})
    rep = post(client, admin, "preview", data).json()
    assert rep["can_commit"] and sheet(rep, "Customer products")["entity"] is None and "Links" in sheet(rep, "Customer products")["note"]
    done = post(client, admin, "commit", data).json()
    assert done["counts"]["customer-product links created"] == 1 and done["link_rows_skipped"] == 1
    new = next(i for i in client.get(f"{API}/customers", headers=admin).json()["items"] if i["code"] == "NEW")
    assert [p["code"] for p in client.get(f"{API}/customers/{new['id']}/products", headers=admin).json()["items"]] == ["ERP"]


def test_view_export_applies_filters(client, admin):
    import io

    import openpyxl

    proj = _project(client, admin, "EX", [["Build", "Late", datetime(2026, 1, 5), datetime(2026, 1, 10), "WFX"], ["Test", "Fine", datetime(2026, 3, 1), datetime(2026, 3, 30), "WFX"]])
    q = f"?as_of=2026-02-01"
    r = client.get(f"{API}/projects/{proj['id']}/view-export{q}&view=detailed&state=delayed", headers=admin)
    assert r.status_code == 200
    rows = list(openpyxl.load_workbook(io.BytesIO(r.content))["Detailed"].iter_rows(values_only=True))
    assert len(rows) == 2 and rows[1][1] == "Late" and rows[1][11] == "Delayed"
    s = list(openpyxl.load_workbook(io.BytesIO(client.get(f"{API}/projects/{proj['id']}/view-export{q}&view=summary", headers=admin).content))["Summary"].iter_rows(values_only=True))
    assert [x[0] for x in s[1:]] == ["Build", "Test"]
    assert client.get(f"{API}/projects/{proj['id']}/view-export?view=x", headers=admin).status_code == 422


def test_teggra_template_v1_strict_check(client, admin):
    import io
    from pathlib import Path

    import openpyxl

    from tests.test_master_import import XLSX, book

    plan = (Path(__file__).parent / "data" / "tegra_plan_v4.xlsx").read_bytes()
    chk = lambda data: client.post(f"{API}/import-templates/teggra/check", files={"file": ("p.xlsx", data, XLSX)}, headers=admin)  # noqa: E731
    ok = chk(plan).json()
    assert ok["ok"] and ok["errors"] == 0 and ok["checked_rows"] > 150  # the frozen layout is the V4 file itself
    blank = client.get(f"{API}/import-templates/teggra", headers=admin)
    assert blank.status_code == 200 and chk(blank.content).json()["ok"]
    assert openpyxl.load_workbook(io.BytesIO(blank.content))["Detailed Project Plan-A"]["B2"].value == "Task / Activity"
    # wrong sheet name, missing / extra / misspelt columns, bad types and words, date order
    bad_sheet = chk(book({"Plan": [["x"], ["Phase"]]})).json()
    assert not bad_sheet["ok"] and bad_sheet["issues"][0]["code"] == "sheet_missing"
    heads = ["Phase", "Task / Activity", "Responsible Party", "Location", "Start Date", "End Date", "Duration (Days)", "Actual Start Date", "Actual End Date", "Onsite/Remote", "Status", "Dependencies", "Resource Allocation", "Resource Name", "Remarks / Notes"]
    h2 = [h if h != "Status" else "Staus" for h in heads] + ["Extra"]
    r = chk(book({"Detailed Project Plan-A": [["title"], h2, ["P", "T", None, None, datetime(2026, 1, 1), datetime(2026, 1, 2), 1, None, None, None, "Done"]]})).json()
    codes = {(i["code"], i["column"]) for i in r["issues"]}
    assert ("missing_column", "Status") in codes and ("unexpected_column", "Staus") in codes and ("unexpected_column", "Extra") in codes
    assert any("Did you mean 'Status'" in i["message"] for i in r["issues"])
    rows = [["title"], heads, ["P", "Good", "WFX", None, datetime(2026, 1, 1), datetime(2026, 1, 5), 4, None, None, "Onsite", "Not Started"],
            ["P", "Bad", "WFX", None, "soon", datetime(2026, 1, 5), -2, None, None, "Hybrid", "Finished"],
            ["P", "Reversed", "WFX", None, datetime(2026, 2, 5), datetime(2026, 2, 1), 1, None, None, "remote", "Done"],
            ["P", None, "WFX", None, datetime(2026, 2, 5), datetime(2026, 2, 6), 1, None, None, None, None]]
    r = chk(book({"Detailed Project Plan-A": rows})).json()
    got = {(i["row"], i["column"], i["code"]) for i in r["issues"]}
    assert {(4, "Start Date", "invalid_date"), (4, "Duration (Days)", "invalid_number"), (4, "Onsite/Remote", "not_allowed"), (4, "Status", "not_allowed"),
            (5, "End Date", "date_order"), (5, "Onsite/Remote", "case"), (5, "Actual End Date", "done_no_actual"), (6, "Task / Activity", "required"), (6, "Status", "required")} <= got
    assert not r["ok"]
    # strict upload is refused with a plain message; a normal upload is not affected
    assert client.post(f"{API}/imports", files={"file": ("p.xlsx", book({"Plan": [["a"], ["b"]]}), XLSX)}, data={"strict": "teggra"}, headers=admin).status_code == 422
    assert client.post(f"{API}/imports", files={"file": ("p.xlsx", plan, XLSX)}, data={"strict": "teggra"}, headers=admin).status_code == 201


def test_project_workbook_creates_everything_or_nothing(client, admin):
    import io
    from pathlib import Path

    import openpyxl

    from tests.test_master_import import XLSX

    def post(path, data, name="w.xlsx"):
        return client.post(f"{API}/project-workbook/{path}", files={"file": (name, data, XLSX)}, headers=admin)

    t = client.get(f"{API}/project-workbook/template", headers=admin)
    assert t.status_code == 200
    wb = openpyxl.load_workbook(io.BytesIO(t.content))
    assert {"Read me", "Project", "Customers", "Products", "Detailed Project Plan-A"} <= set(wb.sheetnames)
    rep = post("preview", t.content).json()
    assert rep["can_commit"], rep["blocking"]
    assert rep["plan"]["ok"] and rep["project"]["parsed"]["code"] == "AURORA-ERP" and rep["project"]["parsed"]["products"] == ["PLM", "ERP"]
    assert client.get(f"{API}/projects", headers=admin).json()["total"] == 0  # preview writes nothing
    done = post("commit", t.content)
    assert done.status_code == 200, done.text
    out = done.json()
    pid = out["project"]["id"]
    proj = client.get(f"{API}/projects/{pid}", headers=admin).json()
    assert proj["code"] == "AURORA-ERP" and proj["current_stage"] == "Requirement gathering" and proj["delay_grace_days"] == 3 and len(proj["products"]) == 2 and len(proj["sites"]) == 1
    assert client.get(f"{API}/projects/{pid}/work-items?size=50", headers=admin).json()["total"] >= 1
    assert client.get(f"{API}/customers", headers=admin).json()["total"] == 1
    # a second run is refused (project code exists) and creates nothing more
    again = post("preview", t.content).json()
    assert not again["can_commit"] and any(i["code"] == "duplicate_project" for i in again["project"]["issues"])
    assert post("commit", t.content).status_code == 409
    # problems are reported per sheet: wrong plan layout, unknown customer and product
    wb2 = openpyxl.load_workbook(io.BytesIO(t.content))
    wb2.remove(wb2["Customers"])
    ws = wb2["Project"]; ws["A2"] = "Nobody"; ws["B2"] = "NEW-1"; ws["H2"] = "GHOST"
    wb2["Detailed Project Plan-A"]["K3"] = "Finished"
    buf = io.BytesIO(); wb2.save(buf)
    bad = post("preview", buf.getvalue()).json()
    codes = {i["code"] for i in bad["project"]["issues"]}
    assert not bad["can_commit"] and {"unknown_customer", "unknown_product"} <= codes and not bad["plan"]["ok"]
    assert post("commit", buf.getvalue()).status_code == 409
    assert client.get(f"{API}/projects", headers=admin).json()["total"] == 1  # still only the first project
