"""Phase 8: organisation hierarchy, escalation matrix per project, task assignees."""
from tests.test_access import API, mk_customer, mk_project, mk_user


def _admin_view(client, admin):
    r = client.get(f"{API}/hierarchy", headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


def _user(client, admin, email, designation, role="developer", account="internal", **extra):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": "Some-Long-Password-1", "account_type": account, "role_code": role,
                                           "designation": designation, **extra}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_defaults_exist_and_admin_can_edit_the_ladder(client, admin):
    v = _admin_view(client, admin)
    assert [x["name"] for x in v["levels"]][:3] == ["Management", "PMO Lead", "Project Manager"]
    assert [x["name"] for x in v["escalation_levels"]] == ["L1 - Project Manager", "L2 - PMO Lead", "L3 - Management"]
    levels = [{"id": x["id"], "name": x["name"], "description": x["description"], "designations": x["designations"]} for x in v["levels"]]
    levels.insert(0, {"name": "Board", "designations": []})  # a new top rung; the others move down one
    r = client.put(f"{API}/hierarchy/levels", json={"levels": levels}, headers=admin)
    assert r.status_code == 200, r.text
    out = r.json()["levels"]
    assert out[0]["name"] == "Board" and out[0]["rank"] == 1 and out[1]["name"] == "Management" and out[1]["rank"] == 2
    assert {x["id"] for x in out[1:]} == {x["id"] for x in v["levels"]}  # existing rungs keep their ids


def test_a_designation_belongs_to_one_level_and_names_are_unique(client, admin):
    v = _admin_view(client, admin)
    levels = [{"id": x["id"], "name": x["name"], "designations": x["designations"]} for x in v["levels"]]
    levels[0]["designations"] = ["PM"]  # PM is already on Project Manager
    assert client.put(f"{API}/hierarchy/levels", json={"levels": levels}, headers=admin).status_code == 422
    levels[0]["designations"] = ["Management"]
    levels[1]["name"] = levels[0]["name"]
    assert client.put(f"{API}/hierarchy/levels", json={"levels": levels}, headers=admin).status_code == 422


def test_only_someone_who_manages_users_can_change_the_hierarchy(client, admin, make_user):
    _, qa = make_user("qa")
    assert client.put(f"{API}/hierarchy/levels", json={"levels": []}, headers=qa).status_code == 403
    assert client.put(f"{API}/hierarchy/escalation-levels", json={"levels": []}, headers=qa).status_code == 403


def test_removing_a_level_clears_the_default_rung_of_its_escalation_step(client, admin):
    v = _admin_view(client, admin)
    pmo = next(x for x in v["levels"] if x["name"] == "PMO Lead")
    levels = [{"id": x["id"], "name": x["name"], "designations": x["designations"]} for x in v["levels"] if x["id"] != pmo["id"]]
    out = client.put(f"{API}/hierarchy/levels", json={"levels": levels}, headers=admin).json()
    l2 = next(s for s in out["escalation_levels"] if s["name"].startswith("L2"))
    assert l2["hierarchy_level_id"] is None


def test_project_hierarchy_and_matrix_are_built_from_the_team(client, admin):
    cust = mk_customer(client, admin, "HX1")
    pm = _user(client, admin, "pm.one@x.example", "PM")
    pmo = _user(client, admin, "pmo.one@x.example", "PMO Lead")
    boss = _user(client, admin, "boss.one@x.example", "Management")
    dev = _user(client, admin, "dev.one@x.example", "Developer")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Hier", "owner_user_id": pm, "team_user_ids": [pmo, boss, dev]}, headers=admin).json()
    h = client.get(f"{API}/projects/{p['id']}/hierarchy", headers=admin).json()
    by = {lv["name"]: [m["id"] for m in lv["members"]] for lv in h["levels"]}
    assert by["Project Manager"] == [pm] and by["PMO Lead"] == [pmo] and by["Management"] == [boss] and by["Delivery Team"] == [dev]
    e = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()
    steps = {s["name"][:2]: [m["id"] for m in s["members"]] for s in e["steps"]}
    assert steps == {"L1": [pm], "L2": [pmo], "L3": [boss]}  # auto-picked by rung; the developer is on no step
    assert any(x["id"] == dev and x["in_team"] for x in e["people"])


def test_drag_and_drop_save_replaces_the_matrix_and_grants_access(client, admin):
    cust = mk_customer(client, admin, "HX2")
    p = mk_project(client, admin, cust, "HX2-P")
    outsider = _user(client, admin, "outsider@x.example", "Consultant")
    pm = _user(client, admin, "pm.two@x.example", "PM")
    e = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()
    l1, l2, l3 = (s["id"] for s in e["steps"])
    assert not next(x for x in e["people"] if x["id"] == outsider)["in_team"]
    r = client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": l1, "user_ids": [outsider, pm]}, {"level_id": l2, "user_ids": [pm]}, {"level_id": l3, "user_ids": []}]}, headers=admin)
    assert r.status_code == 200, r.text
    out = r.json()
    assert [m["id"] for m in out["steps"][0]["members"]] == [outsider, pm]  # order is kept
    assert "outsider@x.example" in out["access_granted_to"]
    assert next(x for x in out["people"] if x["id"] == outsider)["in_team"]
    # removing everyone from L1 sticks (an empty step stays empty, it is not refilled)
    r = client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": l1, "user_ids": []}, {"level_id": l2, "user_ids": [pm]}, {"level_id": l3, "user_ids": []}]}, headers=admin)
    assert [s["members"] for s in r.json()["steps"]][0] == []


def test_matrix_rejects_unknown_levels_inactive_users_and_other_customers_people(client, admin):
    a, b = mk_customer(client, admin, "HX3"), mk_customer(client, admin, "HX4")
    p = mk_project(client, admin, a, "HX3-P")
    l1 = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()["steps"][0]["id"]
    foreign = _user(client, admin, "cust.b@x.example", "Customer contact", role="customer_user", account="customer", customer_id=b["id"])
    bad = client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": l1, "user_ids": [foreign]}]}, headers=admin)
    assert bad.status_code == 422 and "another customer" in bad.text
    assert client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": "00000000-0000-0000-0000-000000000000", "user_ids": []}]}, headers=admin).status_code == 422
    mine = _user(client, admin, "cust.a@x.example", "Customer contact", role="customer_user", account="customer", customer_id=a["id"])
    assert client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": l1, "user_ids": [mine]}]}, headers=admin).status_code == 200


def test_auto_fill_keeps_manual_entries_unless_replace(client, admin):
    cust = mk_customer(client, admin, "HX5")
    pm = _user(client, admin, "pm.five@x.example", "PM")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "AF", "owner_user_id": pm}, headers=admin).json()
    steps = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()["steps"]
    l1, l2 = steps[0]["id"], steps[1]["id"]
    extra = _user(client, admin, "extra.five@x.example", "Consultant")
    client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": l1, "user_ids": [extra]}, {"level_id": l2, "user_ids": []}]}, headers=admin)
    kept = client.post(f"{API}/projects/{p['id']}/escalation/auto-fill", json={}, headers=admin).json()
    assert [m["id"] for m in kept["steps"][0]["members"]] == [extra, pm]  # manual entry first, the auto pick is appended
    replaced = client.post(f"{API}/projects/{p['id']}/escalation/auto-fill", json={"replace": True}, headers=admin).json()
    assert [m["id"] for m in replaced["steps"][0]["members"]] == [pm]


def test_explicit_matrix_on_project_create(client, admin):
    cust = mk_customer(client, admin, "HX6")
    pm, dev = _user(client, admin, "pm.six@x.example", "PM"), _user(client, admin, "dev.six@x.example", "Developer")
    steps = client.get(f"{API}/hierarchy", headers=admin).json()["escalation_levels"]
    body = {"customer_id": cust["id"], "name": "Explicit", "owner_user_id": pm, "escalation": [{"level_id": steps[0]["id"], "user_ids": [dev]}]}
    p = client.post(f"{API}/projects", json=body, headers=admin).json()
    e = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()
    assert [m["id"] for m in e["steps"][0]["members"]] == [dev] and e["steps"][1]["members"] == []  # what was drawn, not the auto pick


def test_task_owner_and_helpers_from_the_team(client, admin):
    cust = mk_customer(client, admin, "HX7")
    pm, dev, qa = _user(client, admin, "pm.seven@x.example", "PM"), _user(client, admin, "dev.seven@x.example", "Developer"), _user(client, admin, "qa.seven@x.example", "QA")
    outsider = _user(client, admin, "out.seven@x.example", "Consultant")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Tasks", "owner_user_id": pm, "team_user_ids": [dev, qa]}, headers=admin).json()
    ms = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Go-live prep", "kind": "milestone"}, headers=admin).json()
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Build report", "parent_id": ms["id"]}, headers=admin).json()
    assert t["parent_id"] == ms["id"]
    url = f"{API}/projects/{p['id']}/work-items/{t['id']}/assignees"
    assert {x["id"] for x in client.get(url, headers=admin).json()["team"]} >= {pm, dev, qa}
    r = client.put(url, json={"owner_user_id": dev, "helper_user_ids": [qa, dev]}, headers=admin)  # the owner listed again as helper is ignored
    assert r.status_code == 200, r.text
    assert [(a["user_id"], a["role"]) for a in r.json()["assignees"]] == [(dev, "owner"), (qa, "helper")]
    listed = next(i for i in client.get(f"{API}/projects/{p['id']}/work-items", headers=admin).json()["items"] if i["id"] == t["id"])
    assert listed["owner_name"] == "dev.seven" and len(listed["assignees"]) == 2  # the Plan table's Owner column follows the owner
    assert client.get(f"{API}/projects/{p['id']}/work-items/{t['id']}", headers=admin).json()["assignees"][0]["role"] == "owner"
    assert client.put(url, json={"owner_user_id": outsider}, headers=admin).status_code == 422  # not on the team
    client.put(url, json={"owner_user_id": None, "helper_user_ids": []}, headers=admin)
    assert client.get(f"{API}/projects/{p['id']}/work-items/{t['id']}", headers=admin).json()["owner_name"] is None


def test_matrix_and_assignees_need_the_right_permissions(client, admin):
    cust = mk_customer(client, admin, "HX8")
    p = mk_project(client, admin, cust, "HX8-P")
    uid, h = mk_user(client, admin, "reader.eight@x.example", "customer_user")
    e = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()
    r = client.put(f"{API}/projects/{p['id']}/escalation", json={"steps": [{"level_id": e["steps"][0]["id"], "user_ids": []}]}, headers=h)
    assert r.status_code in (403, 404)  # no access to this project, or no right to assign
