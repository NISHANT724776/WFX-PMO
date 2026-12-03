"""Phase 9 (step 3): Teams in the Hierarchy master, a team on a project, and assigning down the team's levels."""
from tests.conftest import settle
from tests.test_access import API, mk_customer

PW = "Some-Long-Password-1"


def _user(client, admin, email, role="developer", designation=None):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", "role_code": role, "designation": designation}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _login(client, email):
    settle(email)
    return {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()["access_token"]}


def _team(client, admin, code):
    """Four levels. The people have NO designation: the team alone decides where they sit."""
    a = _user(client, admin, f"a.{code}@x.example", "project_manager")
    b = _user(client, admin, f"b.{code}@x.example", "project_manager")
    c = _user(client, admin, f"c.{code}@x.example", "assistant_pm")
    d, d2 = _user(client, admin, f"d.{code}@x.example"), _user(client, admin, f"d2.{code}@x.example")
    body = {"name": f"Team {code}", "levels": [{"name": "Management", "user_ids": [a]}, {"name": "PM", "user_ids": [b]}, {"name": "APM", "user_ids": [c]}, {"name": "Developers", "user_ids": [d, d2]}]}
    r = client.post(f"{API}/hierarchy/teams", json=body, headers=admin)
    assert r.status_code == 201, r.text
    return r.json(), a, b, c, d, d2


def test_admin_adds_edits_and_deletes_a_team(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t1")
    assert [lv["name"] for lv in t["levels"]] == ["Management", "PM", "APM", "Developers"] and t["member_count"] == 5 and t["project_count"] == 0
    assert [m["id"] for m in t["levels"][3]["members"]] == [d, d2]  # several people on one level, in order
    assert any(x["id"] == t["id"] for x in client.get(f"{API}/hierarchy/teams", headers=admin).json()["items"])
    r = client.put(f"{API}/hierarchy/teams/{t['id']}", json={"name": "Renamed", "levels": [{"name": "Top", "user_ids": [b]}, {"name": "Rest", "user_ids": [a, d]}]}, headers=admin)
    assert r.status_code == 200 and [lv["name"] for lv in r.json()["levels"]] == ["Top", "Rest"] and r.json()["member_count"] == 3
    assert client.delete(f"{API}/hierarchy/teams/{t['id']}", headers=admin).status_code == 204


def test_team_rules(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t2")
    base = {"name": "Other", "levels": [{"name": "L1", "user_ids": [a]}]}
    assert client.post(f"{API}/hierarchy/teams", json={**base, "name": t["name"]}, headers=admin).status_code == 409  # name taken
    twice = client.post(f"{API}/hierarchy/teams", json={"name": "Dup", "levels": [{"name": "L1", "user_ids": [a]}, {"name": "L2", "user_ids": [a]}]}, headers=admin)
    assert twice.status_code == 422 and "two levels" in twice.text
    assert client.post(f"{API}/hierarchy/teams", json={"name": "Dup2", "levels": [{"name": "L1"}, {"name": "l1"}]}, headers=admin).status_code == 422  # same level name
    assert client.post(f"{API}/hierarchy/teams", json={"name": "Empty", "levels": []}, headers=admin).status_code == 422
    client.patch(f"{API}/users/{d2}", json={"status": "DEACTIVATED"}, headers=admin)
    off = client.post(f"{API}/hierarchy/teams", json={"name": "Off", "levels": [{"name": "L1", "user_ids": [d2]}]}, headers=admin)
    assert off.status_code == 422 and "active" in off.text
    cust = mk_customer(client, admin, "T2C")
    client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Uses it", "team_id": t["id"]}, headers=admin)
    used = client.delete(f"{API}/hierarchy/teams/{t['id']}", headers=admin)
    assert used.status_code == 409 and "used by" in used.text  # a team in use is kept


def test_only_hierarchy_managers_change_teams(client, admin, make_user):
    _, qa = make_user("qa")
    assert client.post(f"{API}/hierarchy/teams", json={"name": "Nope", "levels": [{"name": "L1"}]}, headers=qa).status_code == 403


def test_project_with_a_team_shows_its_levels_and_gives_its_people_access(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t3")
    cust = mk_customer(client, admin, "T3C")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "With team", "owner_user_id": b, "team_id": t["id"]}, headers=admin).json()
    assert p["team_id"] == t["id"] and p["team_name"] == t["name"]
    h = client.get(f"{API}/projects/{p['id']}/hierarchy", headers=admin).json()
    assert h["team"]["name"] == t["name"] and [(lv["name"], [m["id"] for m in lv["members"]]) for lv in h["levels"]] == [("Management", [a]), ("PM", [b]), ("APM", [c]), ("Developers", [d, d2])]
    assert h["unplaced"] == []
    me = _login(client, "d.t3@x.example")
    assert client.get(f"{API}/projects/{p['id']}", headers=me).status_code == 200  # a developer on the team can open the project
    # escalation fills upwards: L1 = the level just above the bottom (APM), L2 = PM, L3 = Management
    e = client.get(f"{API}/projects/{p['id']}/escalation", headers=admin).json()
    assert [[m["id"] for m in s["members"]] for s in e["steps"]] == [[c], [b], [a]]


def test_work_is_handed_down_the_teams_levels(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t4")
    cust = mk_customer(client, admin, "T4C")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Chain", "team_id": t["id"]}, headers=admin).json()  # no owner: the chain decides
    task = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Task"}, headers=admin).json()
    url = f"{API}/projects/{p['id']}/work-items/{task['id']}/assignees"
    top = _login(client, "a.t4@x.example")
    view = client.get(url, headers=top).json()
    flags_top = {x["id"]: x["assignable"] for x in view["team"]}
    assert view["has_team"] and {k: flags_top[k] for k in (a, b, c, d, d2)} == {a: True, b: True, c: True, d: True, d2: True}  # the top may assign everyone below, and take a task himself
    assert client.put(url, json={"owner_user_id": b, "helper_user_ids": [d]}, headers=top).status_code == 200
    pm = _login(client, "b.t4@x.example")
    flags = {x["id"]: x["assignable"] for x in client.get(url, headers=pm).json()["team"]}
    assert flags[a] is False and flags[c] is True and flags[d] is True
    up = client.put(url, json={"owner_user_id": b, "helper_user_ids": [d, a]}, headers=pm)
    assert up.status_code == 422 and "lower level" in up.text
    # a person on the same level as someone is not below them
    dev = _login(client, "d.t4@x.example")
    assert client.get(url, headers=dev).json()["can_assign"] is False
    # the Responsible column follows the same rule
    ok = client.patch(f"{API}/projects/{p['id']}/work-items/{task['id']}", json={"responsible_user_id": c}, headers=pm)
    assert ok.status_code == 200
    bad = client.patch(f"{API}/projects/{p['id']}/work-items/{task['id']}", json={"responsible_user_id": a}, headers=pm)
    assert bad.status_code == 422


def test_link_a_team_to_an_existing_project(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t5")
    cust = mk_customer(client, admin, "T5C")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Later"}, headers=admin).json()
    assert client.get(f"{API}/projects/{p['id']}/hierarchy", headers=admin).json()["team"] is None
    r = client.put(f"{API}/projects/{p['id']}/hierarchy/team", json={"team_id": t["id"]}, headers=admin)
    assert r.status_code == 200, r.text
    assert len(r.json()["granted"]) == 5
    assert client.get(f"{API}/projects/{p['id']}/team", headers=admin).json()["team"]["name"] == t["name"]
    assert client.put(f"{API}/projects/{p['id']}/hierarchy/team", json={"team_id": "00000000-0000-0000-0000-000000000001"}, headers=admin).status_code == 422
    assert client.put(f"{API}/projects/{p['id']}/hierarchy/team", json={"team_id": None}, headers=admin).status_code == 200


def test_sub_tasks_can_be_listed_under_a_task(client, admin):
    cust = mk_customer(client, admin, "T6C")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Subs"}, headers=admin).json()
    parent = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Parent"}, headers=admin).json()
    for n in ("Sub 1", "Sub 2"):
        assert client.post(f"{API}/projects/{p['id']}/work-items", json={"title": n, "parent_id": parent["id"]}, headers=admin).status_code == 201
    kids = client.get(f"{API}/projects/{p['id']}/work-items?parent_id={parent['id']}", headers=admin).json()["items"]
    assert sorted(k["title"] for k in kids) == ["Sub 1", "Sub 2"]


def test_my_work_lists_tasks_i_own_am_responsible_for_or_am_told_about(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "t7")
    cust = mk_customer(client, admin, "T7C")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Mine", "team_id": t["id"]}, headers=admin).json()
    mk = lambda title: client.post(f"{API}/projects/{p['id']}/work-items", json={"title": title}, headers=admin).json()["id"]  # noqa: E731
    owned, resp, told, other = mk("Owned"), mk("Responsible"), mk("Told"), mk("Not mine")
    base = f"{API}/projects/{p['id']}/work-items"
    client.put(f"{base}/{owned}/assignees", json={"owner_user_id": d}, headers=admin)
    client.patch(f"{base}/{resp}", json={"responsible_user_id": d}, headers=admin)
    client.patch(f"{base}/{told}", json={"notification_user_id": d}, headers=admin)
    me = _login(client, "d.t7@x.example")
    mine = client.get(f"{base}?mine=true", headers=me).json()["items"]
    assert sorted(i["title"] for i in mine) == ["Owned", "Responsible", "Told"]
    assert client.get(f"{base}?mine=true", headers=_login(client, "d2.t7@x.example")).json()["total"] == 0
    assert client.get(base, headers=me).json()["total"] == 4  # without the filter everything is listed


def test_customer_and_wfx_teams_belong_to_a_customer_and_hold_the_right_people(client, admin):
    cust = mk_customer(client, admin, "HT1")
    mine = client.post(f"{API}/users", json={"email": "c1.ht1@x.example", "full_name": "Cust One", "password": PW, "account_type": "customer", "role_code": "customer_user", "customer_id": cust["id"], "designation": "Customer contact"}, headers=admin)
    assert mine.status_code == 201, mine.text
    w = _user(client, admin, "w.ht1@x.example", "project_manager")
    ok = client.post(f"{API}/hierarchy/teams", json={"name": "HT1 client side", "kind": "customer", "customer_id": cust["id"], "levels": [{"name": "Sponsor", "user_ids": [mine.json()["id"]]}]}, headers=admin)
    assert ok.status_code == 201, ok.text
    assert ok.json()["kind"] == "customer" and ok.json()["customer"] == cust["name"]
    wfx = client.post(f"{API}/hierarchy/teams", json={"name": "HT1 WFX side", "kind": "wfx", "customer_id": cust["id"], "levels": [{"name": "PM", "user_ids": [w]}]}, headers=admin)
    assert wfx.status_code == 201, wfx.text
    # the wrong people are refused on each side, and a customer team needs a customer
    assert client.post(f"{API}/hierarchy/teams", json={"name": "HT1 bad", "kind": "customer", "customer_id": cust["id"], "levels": [{"name": "X", "user_ids": [w]}]}, headers=admin).status_code == 422
    assert client.post(f"{API}/hierarchy/teams", json={"name": "HT1 bad2", "kind": "wfx", "levels": [{"name": "X", "user_ids": [mine.json()["id"]]}]}, headers=admin).status_code == 422
    plain = client.post(f"{API}/users", json={"email": "c2.ht1@x.example", "full_name": "Cust Two", "password": PW, "account_type": "customer", "role_code": "customer_user", "customer_id": cust["id"]}, headers=admin).json()["id"]
    assert client.post(f"{API}/hierarchy/teams", json={"name": "HT1 bad3", "kind": "customer", "levels": [{"name": "X", "user_ids": [plain]}]}, headers=admin).status_code == 422  # not a customer contact
    # the customer page only picks teams from the master
    c = client.get(f"{API}/customers/{cust['id']}", headers=admin).json()
    r = client.patch(f"{API}/customers/{cust['id']}", json={"version": c["version"], "customer_team_id": ok.json()["id"], "wfx_team_id": wfx.json()["id"]}, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["customer_team_id"] == ok.json()["id"]
    assert client.patch(f"{API}/customers/{cust['id']}", json={"version": r.json()["version"], "wfx_team_id": ok.json()["id"]}, headers=admin).status_code == 422
    # the lists can be narrowed
    only = client.get(f"{API}/hierarchy/teams?customer_id={cust['id']}&kind=customer", headers=admin).json()["items"]
    assert [t["name"] for t in only] == ["HT1 client side"]
    assert {t["name"] for t in client.get(f"{API}/hierarchy/teams?customer_id={cust['id']}", headers=admin).json()["items"]} == {"HT1 client side", "HT1 WFX side"}


def test_only_the_super_admin_changes_status_words(client, admin):
    _user(client, admin, "pm.sw@x.example", "project_manager")
    pm = _login(client, "pm.sw@x.example")
    body = {"entity_type": "work_item", "code": "sw_test", "label": "SW test", "category": "in_progress"}
    assert client.post(f"{API}/status-configs", json=body, headers=pm).status_code == 403
    assert client.post(f"{API}/status-configs", json=body, headers=admin).status_code == 201
    assert client.get(f"{API}/status-configs", headers=pm).status_code == 200


def test_customer_notices_reach_the_customer_team(client, admin):
    """A customer without a contact e-mail is reached through its hierarchy team; the project's setup check follows."""
    from app.core.escalation import customer_recipients
    from app.db.session import SessionLocal
    from app.models import Customer
    from tests.test_access import mk_project

    cu = client.post(f"{API}/customers", json={"name": "Reach Co"}, headers=admin)
    assert cu.status_code == 201, cu.text
    cust = cu.json()
    p = mk_project(client, admin, cust, "RCH1")
    check = lambda: {c["key"]: c for c in client.get(f"{API}/projects/{p['id']}/setup-health", headers=admin).json()["checks"]}["email"]  # noqa: E731
    assert check()["ok"] is False and check()["fix"] == "hierarchy"
    person = client.post(f"{API}/users", json={"email": "Darwin.Reach@x.example", "full_name": "Darwin", "password": PW, "account_type": "customer", "role_code": "customer_user",
                                               "customer_id": cust["id"], "designation": "Customer contact"}, headers=admin)
    assert person.status_code == 201, person.text
    team = client.post(f"{API}/hierarchy/teams", json={"name": "Reach client side", "kind": "customer", "customer_id": cust["id"], "levels": [{"name": "Sponsor", "user_ids": [person.json()["id"]]}]}, headers=admin)
    assert team.status_code == 201, team.text
    c = client.get(f"{API}/customers/{cust['id']}", headers=admin).json()
    assert client.patch(f"{API}/customers/{cust['id']}", json={"version": c["version"], "customer_team_id": team.json()["id"]}, headers=admin).status_code == 200
    assert check()["ok"] is True
    with SessionLocal() as db:
        assert customer_recipients(db, db.get(Customer, __import__("uuid").UUID(cust["id"]))) == ["darwin.reach@x.example"]


def test_a_team_drawn_as_a_tree_keeps_its_boxes_and_rebuilds_its_levels(client, admin):
    t, a, b, c, d, d2 = _team(client, admin, "tr")
    drawn = t["tree"]  # an older team is drawn from its levels
    assert [n["user_id"] for n in drawn] == [a, b, c, d, d2] and drawn[1]["parent_key"] == a and drawn[4]["parent_key"] == c
    tree = [
        {"key": "acme", "parent_key": None, "label": "Acme", "user_id": None, "color": "#2f80ed"},
        {"key": "ka", "parent_key": "acme", "label": "CEO", "user_id": a},
        {"key": "sac", "parent_key": "ka", "label": "Sacramento", "user_id": None},
        {"key": "kb", "parent_key": "sac", "label": "PM", "user_id": b},
        {"key": "kc", "parent_key": "ka", "label": "PM", "user_id": c},
        {"key": "kd", "parent_key": "kb", "label": "", "user_id": d},
    ]
    r = client.put(f"{API}/hierarchy/teams/{t['id']}", json={"name": t["name"], "tree": tree, "management": ["CEO"]}, headers=admin)
    assert r.status_code == 200, r.text
    out = r.json()
    assert [lv["name"] for lv in out["levels"]] == ["CEO", "PM", "Level 3"] and out["member_count"] == 4
    assert [lv["is_management"] for lv in out["levels"]] == [True, False, False]
    assert {m["id"]: m["reports_to"] for m in out["levels"][1]["members"]} == {b: a, c: a} and out["levels"][2]["members"][0]["reports_to"] == b
    assert [n["key"] for n in out["tree"]] == [n["key"] for n in tree] and out["tree"][3]["user_name"]  # the boxes come back as drawn
    twice = client.put(f"{API}/hierarchy/teams/{t['id']}", json={"name": t["name"], "tree": [*tree, {"key": "x", "parent_key": "acme", "label": "", "user_id": a}]}, headers=admin)
    assert twice.status_code == 422
    loop = client.put(f"{API}/hierarchy/teams/{t['id']}", json={"name": t["name"], "tree": [{"key": "p", "parent_key": "q", "label": "P"}, {"key": "q", "parent_key": "p", "label": "Q"}]}, headers=admin)
    assert loop.status_code == 422
    # edited as levels again: the tree is drawn from the levels
    r = client.put(f"{API}/hierarchy/teams/{t['id']}", json={"name": t["name"], "levels": [{"name": "Top", "user_ids": [a]}]}, headers=admin)
    assert [n["key"] for n in r.json()["tree"]] == [a]
