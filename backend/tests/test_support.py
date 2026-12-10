from tests.test_access import API, mk_customer, mk_project
from tests.test_task_grid import PW, _login, _user


def _dept(client, admin, code):
    r = client.post(f"{API}/departments", json={"code": code, "name": code}, headers=admin)
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_customer_departments_allocation_tasks_and_workload(client, admin):
    cust = mk_customer(client, admin, "SUPA")
    other = mk_customer(client, admin, "SUPB")
    erp, plm = _dept(client, admin, "SERP"), _dept(client, admin, "SPLM")
    jatin = _user(client, admin, "jatin.sup@x.example", "team_member")
    shiv = _user(client, admin, "shiv.sup@x.example", "team_member")
    vikrant = _user(client, admin, "vikrant.sup@x.example", "team_member")
    rakesh = _user(client, admin, "rakesh.sup@x.example", "team_member")
    team = client.post(f"{API}/hierarchy/teams", json={"name": "ERP Support SUP", "levels": [{"name": "Lead", "user_ids": [vikrant]}, {"name": "Exec", "user_ids": [shiv]}]}, headers=admin).json()

    roles = {r["code"]: r["id"] for r in client.get(f"{API}/support/roles", headers=admin).json()["items"]}
    assert {"support_exec_1", "escalation_manager", "bi_consultant", "account_manager", "vp"} <= set(roles)

    # the customer: support as a whole, ERP in support (served by a team), PLM in implementation
    r = client.patch(f"{API}/support/customers/{cust['id']}", json={"engagement": "support", "support_type": "high"}, headers=admin)
    assert r.status_code == 200, r.text
    r = client.put(f"{API}/support/customers/{cust['id']}/departments", json={"departments": [
        {"department_id": erp, "engagement": "support", "support_type": "low", "team_id": team["id"]},
        {"department_id": plm, "engagement": "implementation", "support_type": "complex"}]}, headers=admin)
    assert r.status_code == 200, r.text
    assert [d["department"]["name"] for d in r.json()["departments"]] == ["SERP", "SPLM"]
    assert client.put(f"{API}/support/customers/{cust['id']}/departments", json={"departments": [{"department_id": erp, "engagement": "maybe"}]}, headers=admin).status_code == 422

    # team default, then a dedicated person on ERP, and an account manager for the whole customer
    assert client.put(f"{API}/support/teams/{team['id']}/slots", json={"slots": [{"role_id": roles["support_exec_1"], "user_id": shiv}, {"role_id": roles["escalation_manager"], "user_id": vikrant}]}, headers=admin).status_code == 200
    ws = client.get(f"{API}/support/customers/{cust['id']}", headers=admin).json()
    erp_row = next(d for d in ws["departments"] if d["department"]["id"] == erp)
    assert erp_row["slots"][roles["support_exec_1"]]["source"] == "team" and erp_row["slots"][roles["support_exec_1"]]["user"]["id"] == shiv
    r = client.put(f"{API}/support/customers/{cust['id']}/slots", json={"slots": [
        {"role_id": roles["support_exec_1"], "department_id": erp, "user_id": jatin},
        {"role_id": roles["account_manager"], "user_id": rakesh}]}, headers=admin)
    assert r.status_code == 200, r.text
    ws = r.json()
    erp_row = next(d for d in ws["departments"] if d["department"]["id"] == erp)
    assert erp_row["slots"][roles["support_exec_1"]] == {"user": erp_row["slots"][roles["support_exec_1"]]["user"], "source": "dedicated"}
    assert erp_row["slots"][roles["support_exec_1"]]["user"]["id"] == jatin
    assert erp_row["slots"][roles["escalation_manager"]]["source"] == "team"
    assert erp_row["slots"][roles["account_manager"]]["source"] == "customer"
    # a slot on a department the customer does not have is refused
    assert client.put(f"{API}/support/customers/{other['id']}/slots", json={"slots": [{"role_id": roles["support_exec_1"], "department_id": erp, "user_id": jatin}]}, headers=admin).status_code == 422

    # tasks: routed to the role holder, unique refs, customer users see only their own
    t1 = client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "department_id": erp, "role_id": roles["support_exec_1"], "title": "Fix the GRN report", "due_date": "2020-01-01", "effort_estimate_h": 4}, headers=admin)
    assert t1.status_code == 201, t1.text
    t1 = t1.json()
    assert t1["assignee"]["id"] == jatin and t1["ref"] == "SUPA-S-0001" and t1["overdue"]
    t2 = client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "department_id": erp, "role_id": roles["bi_consultant"], "title": "New sales dashboard", "effort_estimate_h": 10}, headers=admin).json()
    assert t2["assignee"] is None and t2["ref"] == "SUPA-S-0002"  # nobody holds BI there: it waits in the queue
    assert client.post(f"{API}/support/tasks", json={"customer_id": other["id"], "department_id": erp, "title": "x"}, headers=admin).status_code == 422

    hj = _login(client, "jatin.sup@x.example")
    mine = client.get(f"{API}/support/my-tasks", headers=hj).json()
    assert [i["ref"] for i in mine["items"]] == ["SUPA-S-0001"] and mine["counts"]["overdue"] == 1
    assert client.patch(f"{API}/support/tasks/{t1['id']}", json={"status": "done"}, headers=hj).status_code == 422  # no proof yet
    assert client.patch(f"{API}/support/tasks/{t1['id']}", json={"effort_logged_h": 3.5}, headers=hj).status_code == 200
    r = client.post(f"{API}/support/tasks/{t1['id']}/complete", files=[("files", ("proof.pdf", b"%PDF-1.4 proof", "application/pdf"))], data={"remarks": "Totals fixed"}, headers=hj)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "done" and r.json()["done_on"] and r.json()["files"] == 1 and "Totals fixed" in r.json()["remarks"]
    hs = _login(client, "shiv.sup@x.example")
    assert client.patch(f"{API}/support/tasks/{t1['id']}", json={"status": "open"}, headers=hs).status_code == 403

    # the customer's own user sees only what is given to them
    cu = client.post(f"{API}/users", json={"email": "key.user@supa.example", "full_name": "Key User", "password": PW, "account_type": "customer", "customer_id": cust["id"]}, headers=admin)
    assert cu.status_code == 201, cu.text
    t3 = client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "department_id": erp, "title": "Send the sample file", "assignee_id": cu.json()["id"]}, headers=admin).json()
    hc = _login(client, "key.user@supa.example")
    assert [i["ref"] for i in client.get(f"{API}/support/my-tasks", headers=hc).json()["items"]] == [t3["ref"]]
    assert client.get(f"{API}/support/tasks/{t2['id']}", headers=hc).status_code == 404
    assert client.patch(f"{API}/support/tasks/{t3['id']}", json={"title": "changed"}, headers=hc).status_code == 403
    assert client.post(f"{API}/support/tasks/{t3['id']}/complete", files=[("files", ("sample.xlsx", b"PK data", "application/octet-stream"))], headers=hc).status_code == 200
    assert client.get(f"{API}/support/customers", headers=hc).status_code == 403
    # a customer's person cannot be given another customer's task
    assert client.post(f"{API}/support/tasks", json={"customer_id": other["id"], "title": "y", "assignee_id": cu.json()["id"]}, headers=admin).status_code == 422

    # workload: people x customers by function, tasks and effort apart; the BI queue is its own row
    wl = client.get(f"{API}/support/workload", params={"customer_id": cust["id"]}, headers=admin).json()
    jrow = next(r for r in wl["rows"] if r["person"] and r["person"]["id"] == jatin)
    assert jrow["function"] == "Support execution" and jrow["allocated_to"] == 1 and jrow["total"]["open"] == 0
    q = next(r for r in wl["rows"] if r["person"] is None)
    assert q["function"] == "Reports & BI" and q["total"]["open"] == 1 and q["total"]["est"] == 10
    vrow = next(r for r in wl["rows"] if r["person"] and r["person"]["id"] == vikrant)
    assert vrow["function"] == "Escalation"

    # only customer managers change the allocation
    hr = _login(client, "rakesh.sup@x.example")
    assert client.patch(f"{API}/support/customers/{cust['id']}", json={"engagement": "drop"}, headers=hr).status_code == 403
    assert client.get(f"{API}/support/customers/{cust['id']}", headers=hr).status_code == 200
    lst = client.get(f"{API}/support/customers", params={"engagement": "implementation"}, headers=admin).json()["items"]
    assert any(c["id"] == cust["id"] for c in lst) and not any(c["id"] == other["id"] for c in lst)


def _xlsx(sheets):
    import io

    from openpyxl import Workbook
    wb = Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_allocation_sheet_and_issue_import(client, admin):
    cust = mk_customer(client, admin, "IMPA")
    erp = _dept(client, admin, "IERP")
    fin = _dept(client, admin, "IFIN")
    jat = _user(client, admin, "jatin.imp@x.example", "team_member")
    client.patch(f"{API}/users/{jat}", json={"full_name": "Jatin Yadav"}, headers=admin)
    vik = _user(client, admin, "vikrant.imp@x.example", "team_member")
    client.patch(f"{API}/users/{vik}", json={"full_name": "Vikrant Yadav Imp"}, headers=admin)
    head = ["Client", "Impl/Support", "Support Type", "Support Execution - 1", "Escalation Manager", "Report Priority", "VP's"]
    data = _xlsx({
        "Project Allocation IERP": [head, ["cust  impa ", "Support", "Low", "jatin yadav", "Vikrant Yadav Imp", "Med", "Nobody Known"],
                                    ["Unknown Client", "Support", "Low", "Jatin Yadav", None, None, None]],
        "Project Allocation FA": [head, ["IMPA", "Implementation", "Complex", "Jatin Yadav", None, None, None]],
    })
    # mk_customer names the customer after the code; match on either
    files = {"file": ("alloc.xlsx", data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    pv = client.post(f"{API}/support/import/allocation", files=files, data={"commit": "false"}, headers=admin)
    assert pv.status_code == 200, pv.text
    pv = pv.json()
    sheets = {s["name"]: s for s in pv["sheets"]}
    assert sheets["Project Allocation IERP"]["department"]["id"] == erp and sheets["Project Allocation FA"]["department"] is None
    assert "Nobody Known" in pv["summary"]["unmatched_people"] and "Unknown Client" in pv["summary"]["unmatched_customers"]
    # nothing saved by a preview
    assert client.get(f"{API}/support/customers/{cust['id']}", headers=admin).json()["departments"] == []

    files = {"file": ("alloc.xlsx", data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    done = client.post(f"{API}/support/import/allocation", files=files, data={"commit": "true", "sheet_departments": f'{{"Project Allocation FA": "{fin}"}}'}, headers=admin)
    assert done.status_code == 200, done.text
    assert done.json()["summary"]["departments_added"] == 2
    ws = client.get(f"{API}/support/customers/{cust['id']}", headers=admin).json()
    rows = {d["department"]["id"]: d for d in ws["departments"]}
    roles = {r["code"]: r["id"] for r in ws["roles"]}
    assert rows[erp]["engagement"] == "support" and rows[erp]["support_type"] == "low" and rows[erp]["report_priority"] == "med"
    assert rows[erp]["slots"][roles["support_exec_1"]]["user"]["id"] == jat and rows[erp]["slots"][roles["escalation_manager"]]["user"]["id"] == vik
    assert rows[fin]["engagement"] == "implementation" and rows[fin]["support_type"] == "complex"
    assert ws["customer"]["engagement"] == "support"  # the customer takes the first value it gets
    card = next(c for c in client.get(f"{API}/support/customers", headers=admin).json()["items"] if c["id"] == cust["id"])
    se1 = next(p for p in card["people"] if p["code"] == "support_exec_1")
    assert se1["names"] == ["Jatin Yadav"] and se1["users"][0]["name"] == "Jatin Yadav" and card["user_count"] >= 1

    # issues: pasted IDs go to the role holder; a repeat is skipped
    r = client.post(f"{API}/support/import/tasks", data={"customer_id": cust["id"], "department_id": erp, "role_id": roles["support_exec_1"],
                                                          "text": "HD-1 GRN totals wrong\nHD-2: Invoice print\nHD-1 again", "commit": "true"}, headers=admin)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert [i["status"] for i in items] == ["created", "created", "skipped"]
    assert items[0]["assignee"] == "Jatin Yadav" and items[1]["title"] == "Invoice print"
    # Excel with headers, department by name, an unknown department refused
    data = _xlsx({"Issues": [["Issue ID", "Title", "Department", "Priority", "Due date"], ["HD-3", "Ledger", "IFIN", "P1", "31-12-2026"], ["HD-4", "x", "PLM", "", ""], ["HD-2", "dup", "", "", ""]]})
    r = client.post(f"{API}/support/import/tasks", data={"customer_id": cust["id"], "commit": "false"},
                    files={"file": ("i.xlsx", data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin).json()
    assert [i["status"] for i in r["items"]] == ["new", "error", "skipped"]
    assert r["items"][0]["priority"] == "critical" and r["items"][0]["due_date"] == "2026-12-31" and r["items"][0]["department"] == "IFIN"
    assert client.get(f"{API}/support/import/allocation/template", headers=admin).status_code == 200
    assert client.get(f"{API}/support/import/tasks/template", headers=admin).status_code == 200


def test_task_plan_fields_people_columns_dashboard_and_master(client, admin):
    cust = mk_customer(client, admin, "PLNA")
    erp = _dept(client, admin, "PERP")
    a = _user(client, admin, "a.pln@x.example", "team_member")
    b = _user(client, admin, "b.pln@x.example", "team_member")
    # the customer master carries implementation / support, support type and report priority
    v = client.get(f"{API}/customers/{cust['id']}", headers=admin).json()["version"]
    r = client.patch(f"{API}/customers/{cust['id']}", json={"version": v, "engagement": "support", "support_type": "complex", "report_priority": "high"}, headers=admin)
    assert r.status_code == 200, r.text
    assert (r.json()["engagement"], r.json()["support_type"], r.json()["report_priority"]) == ("support", "complex", "high")
    assert client.patch(f"{API}/customers/{cust['id']}", json={"version": r.json()["version"], "support_type": "huge"}, headers=admin).status_code == 422
    made = client.post(f"{API}/customers", json={"name": "Plan New Co", "engagement": "implementation"}, headers=admin)
    assert made.status_code == 201 and made.json()["engagement"] == "implementation"

    client.put(f"{API}/support/customers/{cust['id']}/departments", json={"departments": [{"department_id": erp, "engagement": "support"}]}, headers=admin)
    roles = {r["code"]: r["id"] for r in client.get(f"{API}/support/roles", headers=admin).json()["items"]}
    client.put(f"{API}/support/customers/{cust['id']}/slots", json={"slots": [{"role_id": roles["support_exec_1"], "department_id": erp, "user_id": a}, {"role_id": roles["vp"], "user_id": b}]}, headers=admin)

    # the customer's own column
    cols = client.put(f"{API}/support/customers/{cust['id']}/columns", json={"columns": [{"label": "Module", "type": "select", "options": ["GRN", "PO"]}], "layout": {"labels": {"remarks": "Notes"}, "hidden": ["est"]}}, headers=admin)
    assert cols.status_code == 200, cols.text
    key = cols.json()["columns"][0]["key"]
    assert cols.json()["layout"]["labels"]["remarks"] == "Notes"

    t = client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "department_id": erp, "role_id": roles["support_exec_1"], "title": "Wrong GRN", "external_ref": "HD-77",
                                                  "issue_type": "bug", "raised_by": "client", "pending_with": "tech", "planned_start": "2026-12-01", "due_date": "2026-12-10",
                                                  "remarks": "first look", "extra": {key: "GRN"}}, headers=admin)
    assert t.status_code == 201, t.text
    t = t.json()
    assert t["assigned_team"] == "support" and t["extra"][key] == "GRN" and t["planned_start"] == "2026-12-01"
    assert t["people"][roles["support_exec_1"]] == {"user": t["people"][roles["support_exec_1"]]["user"], "source": "dedicated"}
    assert t["people"][roles["vp"]]["source"] == "customer"
    # the same issue ID twice is refused
    assert client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "title": "again", "external_ref": "hd-77"}, headers=admin).status_code == 409
    # a person named on the task itself, a revised date, an unknown column refused
    r = client.patch(f"{API}/support/tasks/{t['id']}", json={"people": {roles["support_exec_1"]: b}, "revised_finish": "2026-12-20", "issue_type": "performance"}, headers=admin).json()
    assert r["people"][roles["support_exec_1"]]["source"] == "task" and r["people"][roles["support_exec_1"]]["user"]["id"] == b and r["revised_finish"] == "2026-12-20"
    assert client.patch(f"{API}/support/tasks/{t['id']}", json={"extra": {"nope": 1}}, headers=admin).status_code == 422
    assert client.patch(f"{API}/support/tasks/{t['id']}", json={"issue_type": "rant"}, headers=admin).status_code == 422
    r = client.patch(f"{API}/support/tasks/{t['id']}", json={"people": {roles["support_exec_1"]: None}}, headers=admin).json()
    assert r["people"][roles["support_exec_1"]]["source"] == "dedicated"

    client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "title": "New report", "issue_type": "new_development", "raised_by": "impl", "pending_with": "tech", "assigned_team": "impl"}, headers=admin)
    client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "title": "Explain stock", "issue_type": "explanation", "raised_by": "client", "pending_with": "support", "assigned_team": "support"}, headers=admin)
    d = client.get(f"{API}/support/dashboard", params={"customer_id": cust["id"]}, headers=admin).json()
    assert d["tech_bugs"] == {"client": 1, "impl": 0} and d["tech_new"] == {"client": 0, "impl": 1}
    assert d["client_new"] == 2 and d["pending_support"] == 1
    assert d["matrix"]["support"]["performance"] == 1 and d["matrix"]["impl"]["new_development"] == 1 and d["matrix"]["support"]["explanation"] == 1

    # proof: files on the task, a completed task keeps its last proof
    up = client.post(f"{API}/support/tasks/{t['id']}/complete", files=[("files", ("fix.png", b"png-bytes", "image/png"))], headers=admin)
    assert up.status_code == 200 and up.json()["status"] == "done" and up.json()["actual_start"]
    fs = client.get(f"{API}/support/tasks/{t['id']}/files", headers=admin).json()["items"]
    assert [f["filename"] for f in fs] == ["fix.png"]
    assert client.get(f"{API}/support/tasks/{t['id']}/files/{fs[0]['id']}", headers=admin).content == b"png-bytes"
    assert client.delete(f"{API}/support/tasks/{t['id']}/files/{fs[0]['id']}", headers=admin).status_code == 422
    assert client.post(f"{API}/support/tasks/{t['id']}/complete", files=[("files", ("x.exe", b"MZ", "application/octet-stream"))], headers=admin).status_code == 409
    r = client.patch(f"{API}/support/tasks/{t['id']}", json={"status": "open"}, headers=admin).json()
    assert r["status"] == "open" and r["done_on"] is None


def test_product_team_is_central(client, admin):
    """A person on the product team opens every project and every support customer and task without being granted each one."""
    cust = mk_customer(client, admin, "PRDA")
    proj = mk_project(client, admin, cust, "PRDA-P1")
    pt = _user(client, admin, "pt.prod@x.example", "team_member")
    other = _user(client, admin, "other.prod@x.example", "team_member")
    hp, ho = _login(client, "pt.prod@x.example"), _login(client, "other.prod@x.example")
    task = client.post(f"{API}/support/tasks", json={"customer_id": cust["id"], "title": "Central check", "assignee_id": other}, headers=admin).json()
    assert client.get(f"{API}/projects/{proj['id']}", headers=hp).status_code == 404  # not yet on the product team
    assert client.patch(f"{API}/support/tasks/{task['id']}", json={"remarks": "x"}, headers=hp).status_code == 403
    assert client.get(f"{API}/users", headers=hp).status_code == 403  # no Administration either

    r = client.post(f"{API}/hierarchy/teams", json={"name": "Product team PRD", "kind": "product", "levels": [{"name": "Product", "user_ids": [pt]}]}, headers=admin)
    assert r.status_code == 201, r.text and r.json()["kind"] == "product"
    assert [t["name"] for t in client.get(f"{API}/hierarchy/teams?kind=product", headers=admin).json()["items"]] == ["Product team PRD"]
    hp = _login(client, "pt.prod@x.example")
    assert client.get(f"{API}/projects/{proj['id']}", headers=hp).status_code == 200
    assert client.get(f"{API}/support/customers", headers=hp).json()["can_edit"] is True
    assert client.patch(f"{API}/support/tasks/{task['id']}", json={"remarks": "checked"}, headers=hp).status_code == 200
    assert client.get(f"{API}/projects/{proj['id']}", headers=ho).status_code == 404  # everyone else is unchanged

    # full access, Administration included, without changing the account type
    me = client.get(f"{API}/auth/me", headers=hp).json()
    assert me["is_admin"] is True and me["in_product_team"] is True and me["account_type"] == "internal"
    assert client.get(f"{API}/users", headers=hp).status_code == 200
    row = next(u for u in client.get(f"{API}/users?q=pt.prod", headers=admin).json()["items"])
    assert row["in_product_team"] is True
    assert client.get(f"{API}/users", headers=ho).status_code == 403
    me_o = client.get(f"{API}/auth/me", headers=ho).json()
    assert me_o["is_admin"] is False and me_o["in_product_team"] is False

    # only an admin shapes the product team; the product team is never a project's team
    team = client.get(f"{API}/hierarchy/teams?kind=product", headers=admin).json()["items"][0]
    assert client.post(f"{API}/hierarchy/teams", json={"name": "Sneaky PRD", "kind": "product", "levels": [{"name": "X", "user_ids": [other]}]}, headers=ho).status_code == 403
    p = client.get(f"{API}/projects/{proj['id']}", headers=admin).json()
    r = client.patch(f"{API}/projects/{proj['id']}", json={"version": p.get("version"), "team_id": team["id"]}, headers=admin)
    assert r.status_code == 422 and "product team" in r.text.lower(), r.text
