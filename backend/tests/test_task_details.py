"""Task details (the grid behind a task), assignment notifications + e-mail, and the tracker workbook import."""
import io

import openpyxl

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def _wb() -> bytes:
    wb = openpyxl.Workbook()
    m = wb.active
    m.title = "Master Sheet"
    m.append(["Tracker", None, None, "PLM", None, "ERP", None])
    m.append(["Events", "Responsibility", "SPOC", "Planned Date", "Actual Date", "Planned Date2", "Actual Date2"])
    import datetime as dt
    m.append(["Business Blueprint Creation", "WFX", "Ankit B", dt.datetime(2026, 4, 10), dt.datetime(2026, 4, 13), dt.datetime(2026, 4, 12), dt.datetime(2026, 4, 14)])
    m.append(["Business Blueprint Sign off", "Tegra", "Darwin", dt.datetime(2026, 5, 21), None, dt.datetime(2026, 5, 22), None])
    m.append(["Integration - QA", "WFX", "Mayank", None, None, None, None])
    s = wb.create_sheet("Blue Printing Signoff")
    s.append(["Blueprint Mapping"])
    s.append(["Department/Team", "Mapping Date", "Status"])
    for n, st in (("Price Validation", "Approved"), ("Logistics", "Not Approved"), ("Quality", "Not Approved"), ("Master Data", "Approved"), ("WMS", "Approved")):
        s.append([n, dt.datetime(2026, 3, 12), st])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def test_details_grid_assignment_notifications_and_tracker_import(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "td1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    t = _task(client, admin, p, "Blueprint sign off")
    # a task starts with a default (unsaved) grid; editing it saves one
    g = client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()
    assert g["exists"] is False and g["rows"] == [] and len(g["columns"]) >= 4
    cols = [{"key": "dept", "label": "Department", "type": "text"}, {"key": "when", "label": "Mapping date", "type": "date"}, {"key": "st", "label": "Status", "type": "select", "options": ["Approved", "Not Approved"]}]
    assert client.put(f"{base}/work-items/{t['id']}/details", json={"title": "Blueprint Mapping", "columns": cols}, headers=admin).status_code == 200
    r1 = client.post(f"{base}/work-items/{t['id']}/details/rows", json={"data": {"dept": "Quality", "when": "2026-03-20", "st": "Approved", "junk": "x"}}, headers=admin)
    assert r1.status_code == 201 and r1.json()["data"] == {"dept": "Quality", "when": "2026-03-20", "st": "Approved"}
    r2 = client.post(f"{base}/work-items/{t['id']}/details/rows", json={"data": {"dept": "Logistics"}}, headers=admin).json()
    assert client.post(f"{base}/work-items/{t['id']}/details/rows", json={"data": {"when": "not-a-date"}}, headers=admin).status_code == 422
    assert client.patch(f"{base}/work-items/{t['id']}/details/rows/{r2['id']}", json={"data": {"st": "Not Approved"}}, headers=admin).json()["data"]["st"] == "Not Approved"
    rows = client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()["rows"]
    assert [x["data"]["dept"] for x in rows] == ["Quality", "Logistics"]
    assert client.post(f"{base}/work-items/{t['id']}/details/rows/reorder", json={"ids": [rows[1]["id"], rows[0]["id"]]}, headers=admin).status_code == 200
    assert [x["data"]["dept"] for x in client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()["rows"]] == ["Logistics", "Quality"]
    item = next(i for i in client.get(f"{base}/work-items?size=50", headers=admin).json()["items"] if i["id"] == t["id"])
    assert item["detail_rows"] == 2
    assert client.delete(f"{base}/work-items/{t['id']}/details/rows/{r2['id']}", headers=admin).status_code == 204

    # assigning tells the responsible user and the notification user (in-app and by e-mail), not the person who assigned
    me = _login(client, f"c.td1@x.example")
    before = client.get(f"{API}/notifications", headers=me).json()["unread"]
    client.patch(f"{base}/work-items/{t['id']}", json={"responsible_user_ids": [c], "notification_user_ids": [d]}, headers=admin)
    n = client.get(f"{API}/notifications", headers=me).json()
    assert n["unread"] == before + 1 and n["items"][0]["title"].startswith("Task assigned to you") and "Blueprint sign off" in n["items"][0]["title"]
    other = client.get(f"{API}/notifications", headers=_login(client, "d.td1@x.example")).json()
    assert other["items"][0]["title"].startswith("You will be notified about")
    mails = client.get(f"{API}/notifications/outbox?size=20", headers=admin).json()
    assert any(m["to"] == "c.td1@x.example" and "Task assigned" in m["subject"] for m in (mails["items"] if isinstance(mails, dict) else mails))
    client.patch(f"{base}/work-items/{t['id']}", json={"responsible_user_ids": [c]}, headers=admin)  # unchanged: no second alert
    assert client.get(f"{API}/notifications", headers=me).json()["unread"] == before + 1
    sub = _task(client, admin, p, "A sub task", parent_id=t["id"], responsible_user_ids=[c])  # a sub task assigned on creation also alerts
    assert client.get(f"{API}/notifications", headers=me).json()["unread"] == before + 2 and sub["parent_id"] == t["id"]

    # the tracker workbook: milestones, tasks, schedule-by-product grids, and a sheet becoming the grid of its task; running again does not duplicate
    up = lambda: client.post(f"{base}/tracker-import", files={"file": ("t.xlsx", _wb(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin)
    r = up()
    assert r.status_code == 200, r.text
    assert r.json()["milestones"] == 2 and r.json()["tasks"] == 3 and r.json()["rows"] == 5
    again = up().json()
    assert again["tasks"] == 0 and again["milestones"] == 0
    items = client.get(f"{base}/work-items?size=100", headers=admin).json()["items"]
    sign = next(i for i in items if i["title"] == "Business Blueprint Sign off")
    g = client.get(f"{base}/work-items/{sign['id']}/details", headers=admin).json()
    assert g["title"] == "Blue Printing Signoff" and len(g["rows"]) == 5 and [c["type"] for c in g["columns"]] == ["select", "date", "select"] or g["columns"][1]["type"] == "date"
    create = next(i for i in items if i["title"] == "Business Blueprint Creation")
    gc = client.get(f"{base}/work-items/{create['id']}/details", headers=admin).json()
    assert gc["title"] == "Schedule by product" and [r["data"]["product"] for r in gc["rows"]] == ["PLM", "ERP"] and create["status_category"] == "done"


def test_tracker_attach_only_keeps_the_plan(client, admin):
    p, _, _ = _project(client, admin, "td2", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    t = _task(client, admin, p, "Business Blue Printing - Sign Off (PLM)")
    other = _task(client, admin, p, "Something else")
    r = client.post(f"{base}/tracker-import?attach_only=true", files={"file": ("t.xlsx", _wb(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["milestones"] == 0 and r.json()["tasks"] == 0 and r.json()["rows"] == 5
    items = client.get(f"{base}/work-items?size=50", headers=admin).json()["items"]
    assert sorted(i["title"] for i in items) == ["Business Blue Printing - Sign Off (PLM)", "Something else"]
    g = client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()
    assert g["title"] == "Blue Printing Signoff" and len(g["rows"]) == 5
    assert client.get(f"{base}/work-items/{other['id']}/details", headers=admin).json()["exists"] is False


def test_a_detail_line_has_remarks_files_and_closing_remarks(client, admin):
    p = _project(client, admin, "dl1")[0]
    t = _task(client, admin, p, "Grid")
    base = f"{API}/projects/{p['id']}/work-items/{t['id']}/details"
    r = client.post(f"{base}/rows", json={"data": {"item": "Pricing", "_remarks": "first"}}, headers=admin)
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    up = client.post(f"{API}/projects/{p['id']}/attachments", data={"entity_type": "detail_row", "entity_id": rid}, files={"file": ("proof.txt", b"signed", "text/plain")}, headers=admin)
    assert up.status_code == 201, up.text
    row = next(x for x in client.get(base, headers=admin).json()["rows"] if x["id"] == rid)
    assert row["files"] == 1 and row["data"]["_remarks"] == "first"
    done = client.post(f"{API}/my/detail-items/{rid}/done", json={"done": True, "remarks": "closed with proof"}, headers=admin)
    assert done.status_code == 200, done.text
    row = next(x for x in client.get(base, headers=admin).json()["rows"] if x["id"] == rid)
    assert row["data"]["_done"] and row["data"]["_remarks"] == "first\nclosed with proof"


def test_a_project_adds_its_own_plan_columns(client, admin):
    p = _project(client, admin, "pc1")[0]
    t = _task(client, admin, p, "Build")
    r = client.put(f"{API}/projects/{p['id']}/plan-columns", json={"columns": [{"label": "Effort (days)", "type": "number"}, {"label": "Stage", "type": "select", "options": ["Dev", "QA"]}]}, headers=admin)
    assert r.status_code == 200, r.text
    keys = [c["key"] for c in r.json()["columns"]]
    ok = client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"extra": {keys[0]: "3", keys[1]: "QA"}}, headers=admin)
    assert ok.status_code == 200, ok.text
    assert ok.json()["extra"] == {keys[0]: 3, keys[1]: "QA"}
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"extra": {keys[1]: "Prod"}}, headers=admin).status_code == 422
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"extra": {"nope": 1}}, headers=admin).status_code == 422
    # removing a column drops its values
    client.put(f"{API}/projects/{p['id']}/plan-columns", json={"columns": [r.json()["columns"][1]]}, headers=admin)
    w = next(x for x in client.get(f"{API}/projects/{p['id']}/work-items?size=50", headers=admin).json()["items"] if x["id"] == t["id"])
    assert w["extra"] == {keys[1]: "QA"}


def test_who_may_change_plan_columns_and_detail_columns(client, admin):
    from tests.test_task_grid import _user

    p = _project(client, admin, "pc2")[0]
    t = _task(client, admin, p, "Build")
    base = f"{API}/projects/{p['id']}"
    # the PM (Admin here) renames and hides built-in columns and adds one: everyone on the project sees the same plan
    r = client.put(f"{base}/plan-columns", json={"columns": [{"label": "Effort", "type": "number"}], "layout": {"labels": {"Mode": "Delivery mode"}, "hidden": ["Location"]}}, headers=admin)
    assert r.status_code == 200, r.text
    got = client.get(f"{base}/plan-columns", headers=admin).json()
    assert got["layout"] == {"labels": {"Mode": "Delivery mode"}, "hidden": ["Location"]} and got["columns"][0]["label"] == "Effort"
    # a developer cannot change the plan's columns, but can change the columns of a task's detail grid
    dev_id = _user(client, admin, "dev.cols@x.example", "developer")
    assert client.put(f"{API}/users/{dev_id}/project-access", json={"project_ids": [p["id"]], "view_only_ids": []}, headers=admin).status_code == 200
    dev = _login(client, "dev.cols@x.example")
    assert client.put(f"{base}/plan-columns", json={"columns": []}, headers=dev).status_code == 403
    sheet = client.put(f"{base}/work-items/{t['id']}/details", json={"title": "Details", "columns": [{"key": "item", "label": "Item", "type": "text"}]}, headers=dev)
    assert sheet.status_code == 200, sheet.text
    assert client.get(f"{API}/views", headers=admin).status_code == 404  # the Views master is gone
