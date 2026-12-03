"""Permission sets by designation: the designation picks the set (an Admin can still choose another); an AM works on assigned projects and only
sees the rest; a PM shares a project for viewing; Consultants and Business analysts edit only the detailed view of their assigned projects."""
from tests.test_access import API, mk_customer, mk_project
from tests.test_task_grid import PW, _login


def _mk(client, admin, email, designation, role_code=None):
    body = {"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", "designation": designation}
    if role_code:
        body["role_code"] = role_code
    r = client.post(f"{API}/users", json=body, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def _give(client, admin, uid, pids, view=()):
    assert client.put(f"{API}/users/{uid}/project-access", json={"project_ids": list(pids), "view_only_ids": list(view)}, headers=admin).status_code == 200


def _task(client, h, pid, title="T"):
    r = client.post(f"{API}/projects/{pid}/work-items", json={"title": title, "kind": "task"}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def test_the_designation_picks_the_permission_set(client, admin):
    assert _mk(client, admin, "vp.ps@x.example", "VP")["role"]["code"] == "super_admin"
    assert _mk(client, admin, "am.ps@x.example", "AM")["role"]["code"] == "account_manager"
    assert _mk(client, admin, "pm.ps@x.example", "PM")["role"]["code"] == "project_manager"
    ba = _mk(client, admin, "ba.ps@x.example", "Lead Business analyst")
    assert ba["role"]["code"] == "consultant"
    assert _mk(client, admin, "own.ps@x.example", "Consultant", role_code="project_manager")["role"]["code"] == "project_manager"  # chosen by hand: kept
    r = client.patch(f"{API}/users/{ba['id']}", json={"designation": "PM"}, headers=admin)
    assert r.status_code == 200 and r.json()["role"]["code"] == "project_manager"  # a new designation brings its set


def test_am_works_on_assigned_projects_and_only_sees_the_others(client, admin):
    cust = mk_customer(client, admin, "PSA")
    mine, other = mk_project(client, admin, cust, "PSA1"), mk_project(client, admin, cust, "PSA2")
    am = _mk(client, admin, "am2.ps@x.example", "AM")
    _give(client, admin, am["id"], [mine["id"]])
    h = _login(client, "am2.ps@x.example")
    assert client.get(f"{API}/projects/{other['id']}", headers=h).status_code == 200  # sees every project
    assert client.post(f"{API}/projects/{other['id']}/work-items", json={"title": "No", "kind": "task"}, headers=h).status_code == 403  # but cannot change it
    assert client.patch(f"{API}/projects/{other['id']}", json={"name": "Renamed"}, headers=h).status_code == 403
    _task(client, h, mine["id"], "Yes")  # anything on an assigned project
    assert client.put(f"{API}/projects/{mine['id']}/plan-columns", json={"columns": [{"label": "Effort", "type": "number"}]}, headers=h).status_code == 200


def test_pm_shares_for_viewing_and_consultants_edit_only_the_detailed_view(client, admin):
    cust = mk_customer(client, admin, "PSB")
    p = mk_project(client, admin, cust, "PSB1")
    pm = _mk(client, admin, "pm2.ps@x.example", "PM")
    con = _mk(client, admin, "con.ps@x.example", "Consultant")
    viewer = _mk(client, admin, "view.ps@x.example", "Business analyst")
    _give(client, admin, pm["id"], [p["id"]])
    _give(client, admin, con["id"], [p["id"]])
    hp, hc = _login(client, "pm2.ps@x.example"), _login(client, "con.ps@x.example")
    t = _task(client, hp, p["id"], "Blueprint")
    # the consultant: no changes to the plan itself, but the lines of the task's detailed view
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"title": "Changed"}, headers=hc).status_code == 403
    assert client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "New", "kind": "task"}, headers=hc).status_code == 403
    row = client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/details/rows", json={"data": {}}, headers=hc)
    assert row.status_code == 201, row.text
    # the PM shares the project with someone for viewing only
    v = client.post(f"{API}/projects/{p['id']}/viewers", json={"user_id": viewer["id"]}, headers=hp)
    assert v.status_code == 200 and any(x["id"] == viewer["id"] and x["level"] == "view" for x in v.json()["items"])
    hv = _login(client, "view.ps@x.example")
    assert client.get(f"{API}/projects/{p['id']}", headers=hv).status_code == 200
    assert client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/details/rows", json={"data": {}}, headers=hv).status_code == 403  # view only
    assert client.post(f"{API}/projects/{p['id']}/viewers", json={"user_id": pm["id"]}, headers=hc).status_code == 403  # a consultant cannot share
    assert client.delete(f"{API}/projects/{p['id']}/viewers/{viewer['id']}", headers=hp).status_code == 200
    assert client.get(f"{API}/projects/{p['id']}", headers=hv).status_code == 404
