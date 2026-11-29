"""Phase 9 (step 2): milestone templates (Master), product on tasks, Plan columns, PM-only revisions, assigning down the hierarchy."""
from tests.test_access import API, mk_customer, mk_project, mk_user

PW = "Some-Long-Password-1"


def _user(client, admin, email, designation, role="developer"):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", "role_code": role, "designation": designation}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _product(client, admin, code):
    return client.post(f"{API}/products", json={"code": code, "name": code}, headers=admin).json()["id"]


def test_default_template_has_the_tegra_milestones_in_order(client, admin):
    items = client.get(f"{API}/milestone-templates", headers=admin).json()["items"]
    d = next(t for t in items if t["is_default"])
    names = [i["name"] for i in d["items"]]
    assert len(names) == 13 and names[0] == "Project Kick Off" and names[-1].startswith("Go-Live & Stabilization") and "Data Migration" in names


def test_master_builds_edits_clones_and_deletes_templates(client, admin):
    p = _product(client, admin, "TPLM")
    body = {"name": "Small rollout", "items": [{"name": "Kick Off", "tasks": [{"title": "Welcome call", "product_id": p}]}, {"name": "Go Live"}]}
    t = client.post(f"{API}/milestone-templates", json=body, headers=admin)
    assert t.status_code == 201, t.text
    t = t.json()
    assert [i["name"] for i in t["items"]] == ["Kick Off", "Go Live"] and t["items"][0]["tasks"] == [{"title": "Welcome call", "product_id": p}]
    assert client.post(f"{API}/milestone-templates", json=body, headers=admin).status_code == 409  # name taken
    dup = client.post(f"{API}/milestone-templates", json={"name": "Other", "items": [{"name": "A"}, {"name": "a"}]}, headers=admin)
    assert dup.status_code == 422  # the same milestone twice
    edit = {"name": "Small rollout", "is_default": True, "items": [{"name": "Go Live"}, {"name": "Kick Off"}, {"name": "Training"}]}  # reorder, add, remove a task
    r = client.put(f"{API}/milestone-templates/{t['id']}", json=edit, headers=admin).json()
    assert [i["name"] for i in r["items"]] == ["Go Live", "Kick Off", "Training"] and r["is_default"]
    listed = client.get(f"{API}/milestone-templates", headers=admin).json()["items"]
    assert [x["is_default"] for x in listed].count(True) == 1 and listed[0]["id"] == t["id"]  # only one default
    c = client.post(f"{API}/milestone-templates/{t['id']}/clone", headers=admin).json()
    assert c["name"] == "Small rollout (copy)" and len(c["items"]) == 3 and not c["is_default"]
    assert client.delete(f"{API}/milestone-templates/{c['id']}", headers=admin).status_code == 204
    assert client.get(f"{API}/milestone-templates", headers=admin).json()["items"][-1]["id"] != c["id"]


def test_template_needs_master_permissions(client, admin, make_user):
    _, qa = make_user("qa")
    assert client.post(f"{API}/milestone-templates", json={"name": "Nope"}, headers=qa).status_code == 403
    assert client.get(f"{API}/milestone-templates", headers=qa).status_code in (200, 403)


def test_project_starts_from_a_template_and_apply_never_duplicates(client, admin):
    cust = mk_customer(client, admin, "MT1")
    prod = _product(client, admin, "ERPX")
    client.post(f"{API}/customers/{cust['id']}/products", json={"ids": [prod]}, headers=admin)
    t = client.post(f"{API}/milestone-templates", json={"name": "T1", "items": [{"name": "Kick Off", "tasks": [{"title": "Plan", "product_id": prod}, {"title": "Other"}]}, {"name": "Go Live"}]}, headers=admin).json()
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "From template", "product_ids": [prod], "milestone_template_id": t["id"]}, headers=admin).json()
    assert [x["name"] for x in client.get(f"{API}/projects/{p['id']}/phases", headers=admin).json()] == ["Kick Off", "Go Live"]
    tasks = client.get(f"{API}/projects/{p['id']}/work-items", headers=admin).json()["items"]
    by = {i["title"]: i for i in tasks}
    assert by["Plan"]["product_id"] == prod and by["Other"]["product_id"] is None and by["Plan"]["phase_name"] == "Kick Off"
    again = client.post(f"{API}/projects/{p['id']}/apply-milestone-template", json={"template_id": t["id"]}, headers=admin).json()
    assert again["milestones_added"] == 0 and again["tasks_added"] == 0
    # a milestone added to the template later is added; existing ones and their tasks stay
    client.put(f"{API}/milestone-templates/{t['id']}", json={"name": "T1", "items": [{"name": "Kick Off"}, {"name": "Go Live"}, {"name": "Hypercare", "tasks": [{"title": "Daily check"}]}]}, headers=admin)
    more = client.post(f"{API}/projects/{p['id']}/apply-milestone-template", json={"template_id": t["id"]}, headers=admin).json()
    assert more == {"template": "T1", "milestones_added": 1, "tasks_added": 1}
    assert client.get(f"{API}/projects/{p['id']}/work-items", headers=admin).json()["total"] == 3
    # a starter task's product is dropped on a project that does not have that product
    other = mk_project(client, admin, cust, "MT1-P2")
    client.post(f"{API}/projects/{other['id']}/apply-milestone-template", json={"template_id": t["id"]}, headers=admin)
    assert all(i["product_id"] is None for i in client.get(f"{API}/projects/{other['id']}/work-items", headers=admin).json()["items"])


def test_a_task_can_only_use_a_product_of_its_project(client, admin):
    cust = mk_customer(client, admin, "MT2")
    mine, foreign = _product(client, admin, "P-MINE"), _product(client, admin, "P-OTHER")
    client.post(f"{API}/customers/{cust['id']}/products", json={"ids": [mine, foreign]}, headers=admin)
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Prod", "product_ids": [mine]}, headers=admin).json()
    ok = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "A", "product_id": mine}, headers=admin)
    assert ok.status_code == 201 and ok.json()["product_id"] == mine
    bad = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "B", "product_id": foreign}, headers=admin)
    assert bad.status_code == 422 and "not on the project" in bad.text


def _team_project(client, admin, code):
    cust = mk_customer(client, admin, code)
    pm = _user(client, admin, f"pm.{code.lower()}@x.example", "PM", role="project_manager")
    apm = _user(client, admin, f"apm.{code.lower()}@x.example", "APM", role="assistant_pm")
    dev = _user(client, admin, f"dev.{code.lower()}@x.example", "Developer")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Team", "owner_user_id": pm, "team_user_ids": [apm, dev]}, headers=admin).json()
    return p, pm, apm, dev


def test_plan_columns_owner_party_responsible_and_notification_user(client, admin):
    p, pm, apm, dev = _team_project(client, admin, "PC1")
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Build", "responsible_party": "Partner", "responsible_user_id": dev, "notification_user_id": pm}, headers=admin)
    assert t.status_code == 201, t.text
    row = next(i for i in client.get(f"{API}/projects/{p['id']}/work-items", headers=admin).json()["items"] if i["title"] == "Build")
    assert row["responsible_party"] == "Partner" and row["responsible_user_name"].startswith("dev.") and row["notification_user_name"].startswith("pm.")
    stranger = _user(client, admin, "stranger.pc1@x.example", "QA")
    bad = client.patch(f"{API}/projects/{p['id']}/work-items/{t.json()['id']}", json={"notification_user_id": stranger}, headers=admin)
    assert bad.status_code == 422 and "project team" in bad.text
    cleared = client.patch(f"{API}/projects/{p['id']}/work-items/{t.json()['id']}", json={"responsible_user_id": None}, headers=admin)
    assert cleared.status_code == 200 and cleared.json()["responsible_user_name"] is None


def test_work_is_assigned_down_the_hierarchy_only(client, admin):
    p, pm, apm, dev = _team_project(client, admin, "HA1")
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Task"}, headers=admin).json()
    url = f"{API}/projects/{p['id']}/work-items/{t['id']}/assignees"
    # the Admin / project owner may hand work to anyone on the hierarchy
    assert client.put(url, json={"owner_user_id": apm}, headers=admin).status_code == 200
    # the APM (under the PM) may assign the developer below, but not the PM above
    login = lambda e: {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": e, "password": PW}).json()["access_token"]}  # noqa: E731
    from tests.conftest import settle
    settle("apm.ha1@x.example", "dev.ha1@x.example")
    apm_h = login("apm.ha1@x.example")
    view = client.get(url, headers=apm_h).json()
    flags = {x["id"]: x["assignable"] for x in view["team"]}
    assert flags[dev] is True and flags[pm] is False
    assert client.put(url, json={"owner_user_id": apm, "helper_user_ids": [dev]}, headers=apm_h).status_code == 200
    up = client.put(url, json={"owner_user_id": apm, "helper_user_ids": [dev, pm]}, headers=apm_h)
    assert up.status_code == 422 and "lower level" in up.text
    # the developer has nobody below
    dev_h = login("dev.ha1@x.example")
    assert client.get(url, headers=dev_h).json()["can_assign"] is False


def test_only_the_project_manager_revises_dates(client, admin):
    p, pm, apm, dev = _team_project(client, admin, "RV1")
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Dated", "planned_start": "2026-12-01", "planned_finish": "2026-12-10"}, headers=admin).json()
    from tests.conftest import settle
    settle("apm.rv1@x.example", "pm.rv1@x.example")
    login = lambda e: {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": e, "password": PW}).json()["access_token"]}  # noqa: E731
    rev = {"field": "planned_finish", "new_date": "2026-12-20", "reason": "customer delay"}
    apm_h = login("apm.rv1@x.example")
    no = client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/revisions", json=rev, headers=apm_h)
    assert no.status_code == 403 and "project manager" in no.text
    assert client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/reschedule", json={"finish": "2026-12-21", "reason": "customer delay"}, headers=apm_h).status_code == 403
    pm_h = login("pm.rv1@x.example")
    assert client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/revisions", json=rev, headers=pm_h).status_code == 201
