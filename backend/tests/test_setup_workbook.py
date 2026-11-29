"""The full setup workbook: preview finds problems, commit builds everything in one go, and the calculations happen by themselves."""
import io
from datetime import date

import openpyxl
from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import User
from tests.test_access import API


def _wb(sheets):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        for r in rows:
            ws.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _post(client, admin, path, data):
    return client.post(f"{API}/setup-workbook/{path}", files={"file": ("setup.xlsx", data, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin)


GOOD = {
    "Customers": [["Code", "Name", "Country", "Contact name", "Contact email"], ["ACME", "Acme Industries", "India", "Asha", "asha@acme.example"]],
    "Users": [["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"],
              ["Nishant Sharma", "nishant@setup.example", "internal", "project_manager", "PM", "+91 98765 43210", ""], ["Vaibhav Rao", "vaibhav@setup.example", "internal", "team_member", "Developer", "", ""]],
    "Team": [["Team", "Level", "Person", "Reports to"], ["Setup team", "Manager", "nishant@setup.example", ""], ["Setup team", "Team", "vaibhav@setup.example", "nishant@setup.example"]],
    "Calendar": [["Calendar", "Weekly offs", "Holiday date", "Holiday name", "Location"], ["Setup week", "Sat, Sun", date(2031, 3, 5), "Founders day", ""]],
    "Project": [["Code", "Name", "Customer", "Owner", "Team", "Calendar", "Start", "Grace days", "Status"], ["SETUP-1", "Setup project", "ACME", "nishant@setup.example", "Setup team", "Setup week", date(2031, 3, 3), 2, "ACTIVE"]],
    "Milestones": [["Milestone"], ["Blueprint"], ["Build"]],
    "Tasks": [["Milestone", "Task", "Parent task", "Responsible", "Notification users", "Owner type", "Duration (days)", "Status"],
              ["Blueprint", "Collect requirements", "", "nishant@setup.example", "vaibhav@setup.example", "WFX", 3, "in_progress"],
              ["Blueprint", "Sign off", "", "nishant@setup.example", "", "Customer", 2, "not_started"],
              ["Build", "Configure", "", "Vaibhav Rao", "", "WFX", 4, "not_started"],
              ["Build", "Load balances", "Configure", "vaibhav@setup.example", "", "WFX", 2, "not_started"]],
    "Dependencies": [["Task", "Depends on", "Lag days"], ["Sign off", "Collect requirements", 0], ["Configure", "Sign off", 0]],
}


def test_preview_finds_problems_and_writes_nothing(client, admin):
    bad = {k: [list(r) for r in v] for k, v in GOOD.items()}
    bad["Tasks"][1][3] = "ghost@setup.example"
    bad["Dependencies"].append(["Collect requirements", "Configure", 0])  # a loop
    bad["Project"][1][2] = "NOPE"
    r = _post(client, admin, "preview", _wb(bad))
    assert r.status_code == 200, r.text
    rep = r.json()
    assert not rep["can_commit"]
    msgs = " | ".join(i["message"] for i in rep["issues"])
    assert "ghost@setup.example" in msgs and "loop" in msgs and "NOPE" in msgs
    with SessionLocal() as db:
        assert db.scalar(select(User.id).where(User.email == "nishant@setup.example")) is None


def test_full_setup_builds_everything_and_calculates(client, admin):
    pv = _post(client, admin, "preview", _wb(GOOD))
    assert pv.status_code == 200 and pv.json()["can_commit"], pv.text
    c = pv.json()["counts"]
    assert c["users_new"] == 2 and c["tasks"] == 4 and c["subtasks"] == 1 and c["dependencies"] == 2
    r = _post(client, admin, "commit", _wb(GOOD))
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["project"]["code"] == "SETUP-1" and out["tasks"] == 4 and len(out["credentials"]) == 2
    pid = out["project"]["id"]
    from tests.conftest import settle

    cred = {x["email"]: x["password"] for x in out["credentials"]}
    settle("vaibhav@setup.example", "nishant@setup.example")
    vh = {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": "vaibhav@setup.example", "password": cred["vaibhav@setup.example"]}).json()["access_token"]}
    assert [p["code"] for p in client.get(f"{API}/projects", headers=vh).json()["items"]] == ["SETUP-1"]
    items = {w["title"]: w for w in client.get(f"{API}/projects/{pid}/work-items?size=50", headers=admin).json()["items"]}
    assert items["Collect requirements"]["planned_start"] == "2031-03-03" and items["Collect requirements"]["planned_finish"] == "2031-03-06"
    assert items["Sign off"]["planned_start"] >= "2031-03-07"
    assert items["Configure"]["planned_start"] > items["Sign off"]["planned_finish"]
    for t in items.values():
        assert date.fromisoformat(t["planned_start"]).weekday() < 5 and date.fromisoformat(t["planned_finish"]).weekday() < 5
    assert items["Load balances"]["parent_id"] == items["Configure"]["id"]
    assert [u["full_name"] for u in items["Configure"]["responsible_users"]] == ["Vaibhav Rao"]
    nv = client.get(f"{API}/notifications?size=50", headers=vh).json()["items"]
    assert sum("assigned to you in SETUP-1" in n["title"] for n in nv) == 1 and sum("will follow" in n["title"] for n in nv) == 1
    proj = client.get(f"{API}/projects/{pid}", headers=admin).json()
    assert proj["target_go_live"] is not None
    assert client.get(f"{API}/projects/{pid}/summary", headers=admin).json()["counts"]["total"] == 4
    assert "setup_health" in out
    assert _post(client, admin, "commit", _wb(GOOD)).status_code in (409, 422)


def test_template_downloads_and_previews_clean(client, admin):
    t = client.get(f"{API}/setup-workbook/template", headers=admin)
    assert t.status_code == 200
    r = _post(client, admin, "preview", t.content)
    assert r.status_code == 200
    rep = r.json()
    assert rep["can_commit"], rep["issues"][:5]
    c = rep["counts"]
    assert c["tasks"] == 6 and c["teggra_rows"] == 1 and c["users_new"] == 2 and c["details"] == 2 and c["register"] == 2  # 5 fresh rows + 1 from the Teggra sheet


def test_teggra_layout_combines_with_the_fresh_sheets(client, admin):
    from tests.conftest import settle

    sheets = {
        "Customers": GOOD["Customers"], "Users": GOOD["Users"], "Calendar": GOOD["Calendar"],
        "Project": [["Code", "Name", "Customer", "Owner", "Start", "Description", "Stage"], ["MIX-1", "Mixed layouts", "ACME", "nishant@setup.example", date(2031, 3, 3), "Both layouts in one file", "Kick off"]],
        "Tasks": [["Milestone", "Task", "Responsible", "Duration (days)", "Depends on", "Location", "Mode", "Percent done"],
                  ["Kick off", "Prepare plan", "nishant@setup.example", 2, "", "Pune", "Onsite", 50]],
        "Details": [["Task", "Item", "Responsibility", "Planned date", "Status"], ["Prepare plan", "Draft the milestones", "vaibhav@setup.example", date(2031, 3, 4), "In progress"]],
        "Register": [["Kind", "Title", "Owner", "Impact", "Likelihood", "Task"], ["risk", "Plan may change", "nishant@setup.example", "medium", "low", "Prepare plan"]],
        "Detailed Project Plan-A": [
            ["Teggra plan"],
            ["Phase", "Task / Activity", "Responsible Party", "Location", "Start Date", "End Date", "Duration (Days)", "Actual Start Date", "Actual End Date", "Onsite/Remote", "Status", "Dependencies", "Resource Allocation", "Resource Name", "Remarks / Notes"],
            ["Blueprint", None, None, None, None, None, None, None, None, None, None, None, None, None, None],
            ["Blueprint", "Gather requirements", "JOINT", "Site A", date(2031, 3, 10), date(2031, 3, 12), 3, "-", "-", "Onsite", "In-Progress", "Prepare plan", "", "Vaibhav Rao, Someone Else", "From the Teggra sheet"],
            ["Blueprint", "Sign the blueprint", "Acme", "", date(2031, 3, 13), date(2031, 3, 14), 2, "-", "-", "Remote", "Not Started", "Gather requirements", "", "", ""],
        ],
    }
    pv = _post(client, admin, "preview", _wb(sheets)).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:4])
    assert pv["counts"]["tasks"] == 3 and pv["counts"]["teggra_rows"] == 2 and pv["counts"]["dependencies"] == 2 and pv["counts"]["details"] == 1 and pv["counts"]["register"] == 1
    out = _post(client, admin, "commit", _wb(sheets)).json()
    pid = out["project"]["id"]
    assert out["calculated"]["detail_lines"] == 1 and out["calculated"]["register_items"] == 1
    items = {w["title"]: w for w in client.get(f"{API}/projects/{pid}/work-items?size=50", headers=admin).json()["items"]}
    assert set(items) == {"Prepare plan", "Gather requirements", "Sign the blueprint"}
    g = items["Gather requirements"]
    assert g["responsible_party"] == "JOINT" and g["delivery_mode"] == "onsite" and g["location_label"] == "Site A" and g["status_category"] == "in_progress"
    assert [u["full_name"] for u in g["responsible_users"]] == ["Vaibhav Rao"] and "Someone Else" in (g["remarks"] or "")  # an unknown resource name is kept as a note
    assert items["Prepare plan"]["percent_complete"] == 50 and items["Prepare plan"]["delivery_mode"] == "onsite"
    assert g["planned_start"] >= items["Prepare plan"]["planned_finish"]  # its dependency on "Prepare plan" was honoured
    assert items["Sign the blueprint"]["planned_start"] >= g["planned_finish"]
    detail = client.get(f"{API}/projects/{pid}/work-items/{items['Prepare plan']['id']}/details", headers=admin).json()
    assert [r["data"]["item"] for r in detail["rows"]] == ["Draft the milestones"]
    reg = client.get(f"{API}/projects/{pid}/register", headers=admin).json()["items"]
    assert [x["title"] for x in reg] == ["Plan may change"] and reg[0]["task_title"] == "Prepare plan"
    assert client.get(f"{API}/projects/{pid}", headers=admin).json()["current_stage"] == "Kick off"
    # a Teggra row that names no known task keeps its text as a note instead of failing the import
    sheets["Detailed Project Plan-A"][3][11] = "Something outside this file"
    pv2 = _post(client, admin, "preview", _wb({**sheets, "Project": [sheets["Project"][0], ["MIX-2", *sheets["Project"][1][1:]]]})).json()
    assert pv2["can_commit"], (pv2["blocking"], pv2["issues"][:3])
