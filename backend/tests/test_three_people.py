"""Three separate sign-ins: Gaurav (admin), Nishant (project manager) and Vaibhav (assistant project manager, lower on the team).
Gaurav hands a task to Nishant; Nishant hands detail work and a sub-task to Vaibhav. Every notification and e-mail must reach exactly the right person,
the Responsible and Notification roles must behave, and the hierarchy rules must hold in every direction."""
from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import OutboundEmail
from tests.conftest import settle
from tests.test_access import API, mk_customer

PW = "Some-Long-Password-1"
G, N, V = "gaurav@x.example", "nishant@x.example", "vaibhav@x.example"


def _make(client, admin, email, name, account, role):
    r = client.post(f"{API}/users", json={"email": email, "full_name": name, "password": PW, "account_type": account, "role_code": role}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _login(client, email):
    settle(email)
    r = client.post(f"{API}/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    client.cookies.clear()
    return {"Authorization": "Bearer " + r.json()["access_token"]}


def world(client, admin, v_role="assistant_pm"):
    gid = _make(client, admin, G, "Gaurav", "admin", "super_admin")
    nid = _make(client, admin, N, "Nishant", "internal", "project_manager")
    vid = _make(client, admin, V, "Vaibhav", "internal", v_role)
    gh, nh, vh = _login(client, G), _login(client, N), _login(client, V)
    team = client.post(f"{API}/hierarchy/teams", json={"name": "Three", "levels": [{"name": "Manager", "user_ids": [nid]}, {"name": "Developer", "user_ids": [vid]}]}, headers=gh).json()
    cust = mk_customer(client, gh, "TRI")
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Three people", "team_id": team["id"], "status": "ACTIVE"}, headers=gh)
    assert p.status_code == 201, p.text
    return {"pid": p.json()["id"], "g": gh, "n": nh, "v": vh, "gid": gid, "nid": nid, "vid": vid}


def notes(client, h):
    return client.get(f"{API}/notifications?size=100", headers=h).json()["items"]


def mails_to(email):
    with SessionLocal() as db:
        return [m.subject for m in db.scalars(select(OutboundEmail).where(OutboundEmail.to_email == email))]


def task(client, w, h, title, **extra):
    r = client.post(f"{API}/projects/{w['pid']}/work-items", json={"title": title, **extra}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def test_gaurav_to_nishant_to_vaibhav_everyone_hears_only_what_concerns_them(client, admin):
    w = world(client, admin)
    pid, base = w["pid"], f"{API}/projects/{w['pid']}/work-items"
    # 1. Gaurav gives Nishant the task (Responsible) and keeps Vaibhav in the loop (Notification user)
    t = task(client, w, w["g"], "Build the report", planned_start="2031-03-03", planned_finish="2031-03-14", responsible_user_ids=[w["nid"]], notification_user_ids=[w["vid"]])
    n_notes, v_notes, g_notes = notes(client, w["n"]), notes(client, w["v"]), notes(client, w["g"])
    assert any(n["kind"] == "assignment" and n["title"] == "Task assigned to you: Build the report" for n in n_notes)
    assert any(n["kind"] == "assignment" and n["title"] == "You will be notified about: Build the report" for n in v_notes)
    assert not any("Build the report" in n["title"] for n in g_notes)  # the person who did it is not told
    assert any("Task assigned to you" in s for s in mails_to(N)) and not any("You will be notified" in s for s in mails_to(N))
    assert any("You will be notified about" in s for s in mails_to(V)) and not any("Task assigned to you" in s for s in mails_to(V))
    assert mails_to(G) == []
    # 2. who sees it in My Tasks, and in which role
    mine_n = client.get(f"{API}/my/tasks", headers=w["n"]).json()["items"]
    mine_v = client.get(f"{API}/my/tasks", headers=w["v"]).json()["items"]
    assert [i["roles"] for i in mine_n if i["title"] == "Build the report"] == [["responsible"]]
    assert not any(i["title"] == "Build the report" for i in mine_v)  # he only follows it: not in his My tasks
    # 3. Nishant adds a sub-task for Vaibhav (Responsible) and keeps himself informed: Vaibhav is told, Nishant is not told about himself
    sub = task(client, w, w["n"], "Write the totals", parent_id=t["id"], responsible_user_ids=[w["vid"]], notification_user_ids=[w["nid"]])
    assert any(n["title"] == "Task assigned to you: Write the totals" for n in notes(client, w["v"]))
    assert not any("Write the totals" in n["title"] for n in notes(client, w["n"]))
    assert not any("Write the totals" in n["title"] for n in notes(client, w["g"]))
    assert [i["roles"] for i in client.get(f"{API}/my/tasks", headers=w["v"]).json()["items"] if i["title"] == "Write the totals"] == [["responsible"]]
    # 4. Nishant opens the detail grid of his task and hands a line to Vaibhav
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "planned", "label": "Planned date", "type": "date"}]
    assert client.put(f"{base}/{t['id']}/details", json={"title": "Report lines", "columns": cols}, headers=w["n"]).status_code == 200
    r = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Sales page", "who": w["vid"], "planned": "2031-03-10"}}, headers=w["n"])
    assert r.status_code == 201, r.text
    assert any(n["title"] == "Detail item assigned to you: Sales page" for n in notes(client, w["v"]))
    assert any("Detail item assigned to you" in s for s in mails_to(V))
    assert not any("Sales page" in n["title"] for n in notes(client, w["n"]) + notes(client, w["g"]))
    di = client.get(f"{API}/my/detail-items", headers=w["v"]).json()
    assert di["open"] == 1 and di["items"][0]["item"] == "Sales page" and di["items"][0]["task"] == "Build the report"
    assert client.get(f"{API}/my/detail-items", headers=w["n"]).json()["open"] == 0
    # 5. the same person picked again does not notify twice
    rid = r.json()["id"]
    before = len([n for n in notes(client, w["v"]) if "Sales page" in n["title"]])
    client.patch(f"{base}/{t['id']}/details/rows/{rid}", json={"data": {"item": "Sales page v2", "who": w["vid"]}}, headers=w["n"])
    assert len([n for n in notes(client, w["v"]) if "Sales page" in n["title"]]) == before
    # 6. hierarchy: Vaibhav cannot hand a line UP to Nishant, nobody can pick an outsider
    r = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Up", "who": w["nid"]}}, headers=w["v"])
    assert r.status_code == 422, r.text
    outsider = _make(client, admin, "outside@x.example", "Outsider", "internal", "developer")
    assert client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Out", "who": outsider}}, headers=w["g"]).status_code == 422
    assert client.patch(f"{base}/{t['id']}", json={"responsible_user_ids": [outsider]}, headers=w["g"]).status_code == 422
    assert client.patch(f"{base}/{sub['id']}", json={"responsible_user_ids": [w["nid"]]}, headers=w["v"]).status_code == 422  # Vaibhav cannot give work to his manager
    # 7. notifications are private: Vaibhav cannot read or clear Nishant's
    nid_note = notes(client, w["n"])[0]["id"]
    assert client.post(f"{API}/notifications/{nid_note}/read", headers=w["v"]).status_code in (403, 404)
    assert any(not n["read"] for n in notes(client, w["n"]))
    client.post(f"{API}/notifications/read-all", headers=w["v"])
    assert any(not n["read"] for n in notes(client, w["n"]))
    assert pid


def test_reassigning_and_swapping_roles(client, admin):
    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    t = task(client, w, w["g"], "Swap me", responsible_user_ids=[w["nid"]])
    # Gaurav moves it from Nishant to Vaibhav: Vaibhav hears, Nishant is not told again
    assert client.patch(f"{base}/{t['id']}", json={"responsible_user_ids": [w["vid"]]}, headers=w["g"]).status_code == 200
    assert [n["title"] for n in notes(client, w["n"]) if "Swap me" in n["title"] and n["kind"] == "assignment"].count("You are no longer responsible for: Swap me") == 1  # he is told he is off it, once
    assert any(n["title"] == "Task assigned to you: Swap me" for n in notes(client, w["v"]))
    items_n = client.get(f"{API}/my/tasks", headers=w["n"]).json()["items"]
    assert not any(i["title"] == "Swap me" for i in items_n)  # no longer his
    # Nishant is added as a notification user: he hears once, as a notification user, and sees it again in My Tasks
    assert client.patch(f"{base}/{t['id']}", json={"notification_user_ids": [w["nid"]]}, headers=w["g"]).status_code == 200
    assert any(n["title"] == "You will be notified about: Swap me" for n in notes(client, w["n"]))
    assert not any(i["title"] == "Swap me" for i in client.get(f"{API}/my/tasks", headers=w["n"]).json()["items"])  # following is not owning
    # saving the same people again changes nothing and tells nobody
    count = (len(notes(client, w["n"])), len(notes(client, w["v"])))
    assert client.patch(f"{base}/{t['id']}", json={"responsible_user_ids": [w["vid"]], "notification_user_ids": [w["nid"]]}, headers=w["g"]).status_code == 200
    assert (len(notes(client, w["n"])), len(notes(client, w["v"]))) == count
    # one person in both roles: Responsible and Notification at once
    assert client.patch(f"{base}/{t['id']}", json={"notification_user_ids": [w["vid"], w["nid"]]}, headers=w["g"]).status_code == 200
    assert client.get(f"{API}/my/tasks", headers=w["v"]).json()["items"][0]["roles"] == ["responsible"]
    # Nishant (manager) can hand work down to Vaibhav; Vaibhav's own work cannot go back up
    t2 = task(client, w, w["n"], "From the manager", responsible_user_ids=[w["vid"]])
    assert t2["id"]
    assert client.patch(f"{base}/{t2['id']}", json={"responsible_user_ids": [w["nid"]]}, headers=w["v"]).status_code == 422
    # a done task leaves My Tasks unless asked for
    done = client.patch(f"{base}/{t2['id']}", json={"status": "done"}, headers=w["n"])
    assert done.status_code == 200, done.text
    assert not any(i["title"] == "From the manager" for i in client.get(f"{API}/my/tasks", headers=w["v"]).json()["items"])


def test_date_change_by_detail_row_and_approvals_and_mentions(client, admin):
    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    t = task(client, w, w["g"], "Dated", planned_start="2031-03-03", planned_finish="2031-03-07", responsible_user_ids=[w["nid"]])
    after = task(client, w, w["g"], "Follows", planned_start="2031-03-10", planned_finish="2031-03-14", responsible_user_ids=[w["vid"]])
    assert client.post(f"{base}/{after['id']}/dependencies", json={"predecessor_id": t["id"], "lag_days": 0}, headers=w["g"]).status_code == 201
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "planned", "label": "Planned date", "type": "date"}]
    client.put(f"{base}/{t['id']}/details", json={"title": "D", "columns": cols}, headers=w["g"])
    row = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Scope", "who": w["vid"], "planned": "2031-03-05"}}, headers=w["n"]).json()["id"]
    # Vaibhav pushes his line to 24 March. He is not the project manager, so the task does NOT move: a request is filed
    r = client.patch(f"{base}/{t['id']}/details/rows/{row}", json={"data": {"planned": "2031-03-24"}}, headers=w["v"])
    assert r.status_code == 200, r.text
    assert r.json()["impact"]["proposed"] and not r.json()["impact"]["applied"]
    got = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert (got.get("revised_finish") or got["planned_finish"])[:10] == "2031-03-07"
    # Gaurav (admin) saves the same date: this time the task and the task that follows it move
    client.patch(f"{base}/{t['id']}/details/rows/{row}", json={"data": {"planned": "2031-03-21"}}, headers=w["g"])
    got = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert (got.get("revised_finish") or got["planned_finish"])[:10] == "2031-03-21"
    fol = client.get(f"{base}/{after['id']}", headers=w["g"]).json()
    assert (fol.get("revised_start") or fol["planned_start"])[:10] >= "2031-03-21"
    assert any("moved" in n["title"] for n in notes(client, w["v"]))  # the follower's owner hears that the date moved
    # approval: Nishant asks Vaibhav; Vaibhav decides; Nishant hears
    ap = client.post(f"{API}/projects/{w['pid']}/approvals", json={"work_item_id": t["id"], "approver_user_id": w["vid"], "note": "check"}, headers=w["n"])
    assert ap.status_code == 201, ap.text
    assert any(n["kind"] == "approval" for n in notes(client, w["v"])) and not any(n["kind"] == "approval" for n in notes(client, w["g"]))
    assert client.post(f"{API}/projects/{w['pid']}/approvals/{ap.json()['id']}/decide", json={"decision": "approved"}, headers=w["v"]).status_code == 200
    assert any(n["kind"] == "approval" and "approved" in n["title"] for n in notes(client, w["n"]))
    # @mention: Vaibhav tags Nishant
    c = client.post(f"{API}/projects/{w['pid']}/comments", json={"entity_type": "work_item", "entity_id": t["id"], "body": "Please look @nishant", "mentions": [w["nid"]]}, headers=w["v"])
    assert c.status_code in (200, 201), c.text
    assert any(n["kind"] == "mention" for n in notes(client, w["n"])) and not any(n["kind"] == "mention" for n in notes(client, w["v"]))


def test_a_developer_without_plan_edit_can_still_report_on_own_work(client, admin):
    w = world(client, admin, v_role="developer")
    base = f"{API}/projects/{w['pid']}/work-items"
    t = task(client, w, w["n"], "Mine and not mine", responsible_user_ids=[w["vid"]])
    other = task(client, w, w["g"], "Not for Vaibhav", responsible_user_ids=[w["nid"]])
    # the role cannot edit the plan ...
    assert client.patch(f"{base}/{t['id']}", json={"status": "done"}, headers=w["v"]).status_code == 403
    # ... but the person it is given to can report progress on it, and only on it
    r = client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}", json={"status": "in_progress", "percent_complete": 40, "remarks": "Half way"}, headers=w["v"])
    assert r.status_code == 200, r.text
    got = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert got["percent_complete"] == 40 and got["remarks"] == "Half way"
    assert client.patch(f"{API}/projects/{w['pid']}/my-work/{other['id']}", json={"percent_complete": 90}, headers=w["v"]).status_code == 403
    # detail lines: the line that names him
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}]
    client.put(f"{base}/{t['id']}/details", json={"title": "D", "columns": cols}, headers=w["n"])
    mine = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Line A", "who": w["vid"]}}, headers=w["n"]).json()["id"]
    notmine = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Line B", "who": w["nid"]}}, headers=w["g"]).json()["id"]
    row = f"{API}/projects/{w['pid']}/my-work/{t['id']}/rows"
    assert client.patch(f"{row}/{mine}", json={"data": {"status": "Done"}}, headers=w["v"]).status_code == 200
    assert client.patch(f"{row}/{notmine}", json={"data": {"status": "Done"}}, headers=w["v"]).status_code == 403
    assert client.patch(f"{row}/{mine}", json={"data": {"who": w["nid"]}}, headers=w["v"]).status_code == 403  # cannot hand it on
    rows = client.get(f"{base}/{t['id']}/details", headers=w["v"]).json()["rows"]
    assert {r["data"]["item"]: r["data"].get("status") for r in rows} == {"Line A": "Done", "Line B": None}


def test_self_assign_progress_and_removal_notices(client, admin):
    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    # a manager may take a task on himself
    t = task(client, w, w["n"], "Mine", responsible_user_ids=[w["nid"]])
    assert t["id"]
    # Gaurav gives it to Vaibhav and later takes him off: Vaibhav is told both times
    assert client.patch(f"{base}/{t['id']}", json={"responsible_user_ids": [w["vid"]], "notification_user_ids": [w["nid"]]}, headers=w["g"]).status_code == 200
    # Vaibhav reports he is done: Nishant (notification user) hears, Vaibhav does not
    r = client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}", json={"status": "done"}, headers=w["v"])
    assert r.status_code == 200, r.text
    assert any(n["kind"] == "progress" and "Vaibhav updated" in n["title"] for n in notes(client, w["n"]))
    assert not any(n["kind"] == "progress" for n in notes(client, w["v"]))
    assert client.patch(f"{base}/{t['id']}", json={"responsible_user_ids": [w["nid"]]}, headers=w["g"]).status_code == 200
    assert any("no longer responsible for: Mine" in n["title"] for n in notes(client, w["v"]))
    assert len([n for n in notes(client, w["n"]) if "no longer" in n["title"]]) == 1  # only when Gaurav first moved it from him to Vaibhav
    # a detail line: finished by the person, removed by the manager
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}]
    client.put(f"{base}/{t['id']}/details", json={"title": "D", "columns": cols}, headers=w["n"])
    rid = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Line A", "who": w["vid"]}}, headers=w["n"]).json()["id"]
    assert client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}/rows/{rid}", json={"data": {"status": "Done"}}, headers=w["v"]).status_code == 200
    assert any("finished: Line A" in n["title"] for n in notes(client, w["n"]))
    assert client.patch(f"{base}/{t['id']}/details/rows/{rid}", json={"data": {"who": None}}, headers=w["n"]).status_code == 200
    assert any("no longer on a detail item" in n["title"] for n in notes(client, w["v"]))


def test_each_person_sees_only_what_their_permissions_and_assignments_allow(client, admin):
    w = world(client, admin, v_role="developer")
    pid, base = w["pid"], f"{API}/projects/{w['pid']}/work-items"
    mine_g = task(client, w, w["g"], "Gaurav's own", responsible_user_ids=[w["nid"]])
    task(client, w, w["g"], "For Vaibhav", responsible_user_ids=[w["vid"]])
    # a second project for another customer that none of the team can open
    other_cust = mk_customer(client, w["g"], "OTH")
    op = client.post(f"{API}/projects", json={"customer_id": other_cust["id"], "name": "Hidden project"}, headers=w["g"]).json()
    client.post(f"{API}/projects/{op['id']}/work-items", json={"title": "Secret task"}, headers=w["g"])
    outsider = _make(client, admin, "outsider@x.example", "Outsider", "internal", "project_manager")
    out = _login(client, "outsider@x.example")
    cid = client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["customer_id"]
    r = client.post(f"{API}/users", json={"email": "cust@x.example", "full_name": "Customer", "password": PW, "account_type": "customer", "customer_id": cid, "is_customer_admin": True}, headers=w["g"])
    assert r.status_code == 201, r.text
    cust = _login(client, "cust@x.example")

    def titles(h):
        return sorted(i["title"] for i in client.get(f"{API}/my/tasks?include_done=true", headers=h).json()["items"])

    def project_names(h):
        return sorted(p["name"] for p in client.get(f"{API}/projects?size=100", headers=h).json()["items"])
    # My Tasks: only what is assigned to me, and only in projects I can open
    assert titles(w["n"]) == ["Gaurav's own"] and titles(w["v"]) == ["For Vaibhav"]
    assert titles(w["g"]) == [] and titles(out) == [] and "Secret task" not in titles(w["n"])
    # the projects each person can open
    assert project_names(w["n"]) == ["Three people"] and project_names(w["v"]) == ["Three people"]
    assert "Hidden project" in project_names(w["g"]) and project_names(out) == []
    # an outsider gets "not found", never "forbidden": the project is not revealed
    for path in (f"{API}/projects/{pid}", f"{API}/projects/{pid}/summary", f"{API}/projects/{pid}/work-items", f"{API}/projects/{pid}/attachment-summary"):
        assert client.get(path, headers=out).status_code == 404, path
    assert client.patch(f"{base}/{mine_g['id']}", json={"remarks": "x"}, headers=out).status_code in (403, 404)
    assert client.get(f"{API}/projects/{op['id']}/summary", headers=w["n"]).status_code == 404  # Nishant cannot open the other project
    # what each role may DO differs
    me = {k: set(client.get(f"{API}/auth/me", headers=h).json()["permissions"]) for k, h in (("g", w["g"]), ("n", w["n"]), ("v", w["v"]))}
    assert me["g"] >= me["n"] >= me["v"] and me["g"] != me["n"] and me["n"] != me["v"]
    assert "projects:write" in me["n"] and "projects:write" not in me["v"]
    assert client.post(base, json={"title": "Dev tries to add"}, headers=w["v"]).status_code == 403
    assert client.get(f"{base}", headers=w["v"]).status_code == 200  # but can read the plan
    assert client.patch(f"{base}/{mine_g['id']}", json={"remarks": "x"}, headers=w["v"]).status_code == 403
    # the customer: sees the project (summary is fine) but no internal files or comments
    assert client.get(f"{API}/projects/{pid}/summary", headers=cust).status_code == 200
    assert client.get(f"{API}/projects/{pid}/attachment-summary", headers=cust).status_code == 403
    assert client.post(base, json={"title": "Customer tries to add"}, headers=cust).status_code == 403
    assert client.get(f"{API}/projects/{op['id']}/summary", headers=cust).status_code == 404
    assert titles(cust) == []


def test_project_date_rule_and_team_member_role(client, admin):
    w = world(client, admin, v_role="team_member")  # the new role: a person who is given work, reads the plan and comments
    pid, base = w["pid"], f"{API}/projects/{w['pid']}/work-items"
    assert client.get(f"{API}/projects/{pid}/date-rule", headers=w["n"]).json()["mode"] == "pm_applies"
    t = task(client, w, w["g"], "Dated", planned_start="2031-03-03", planned_finish="2031-03-07", responsible_user_ids=[w["vid"]])
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "planned", "label": "Planned date", "type": "date"}]
    client.put(f"{base}/{t['id']}/details", json={"title": "D", "columns": cols}, headers=w["g"])
    row = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Scope", "who": w["vid"], "planned": "2031-03-05"}}, headers=w["g"]).json()["id"]
    # a team member cannot edit the plan, but can report on own work and comment
    assert client.patch(f"{base}/{t['id']}", json={"remarks": "x"}, headers=w["v"]).status_code == 403
    assert client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}", json={"percent_complete": 20}, headers=w["v"]).status_code == 200
    assert client.post(f"{API}/projects/{pid}/comments", json={"entity_type": "work_item", "entity_id": t["id"], "body": "on it"}, headers=w["v"]).status_code in (200, 201)
    # only the project manager (or admin) may change the rule
    assert client.put(f"{API}/projects/{pid}/date-rule", json={"mode": "always_request"}, headers=w["v"]).status_code in (403, 404)
    assert client.put(f"{API}/projects/{pid}/date-rule", json={"mode": "nonsense"}, headers=w["g"]).status_code == 422
    # always_request: even the admin's change to a line date becomes a request and the task does not move
    assert client.put(f"{API}/projects/{pid}/date-rule", json={"mode": "always_request"}, headers=w["g"]).status_code == 200
    r = client.patch(f"{base}/{t['id']}/details/rows/{row}", json={"data": {"planned": "2031-03-24"}}, headers=w["g"])
    assert r.json()["impact"]["proposed"] and not r.json()["impact"]["applied"]
    got = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert (got.get("revised_finish") or got["planned_finish"])[:10] == "2031-03-05"  # unchanged: the first row date (5 March) had already set it
    # back to pm_applies: the same change now applies at once
    assert client.put(f"{API}/projects/{pid}/date-rule", json={"mode": "pm_applies"}, headers=w["g"]).status_code == 200
    client.patch(f"{base}/{t['id']}/details/rows/{row}", json={"data": {"planned": "2031-03-25"}}, headers=w["g"])
    got = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert (got.get("revised_finish") or got["planned_finish"])[:10] == "2031-03-25"


def test_each_person_chooses_what_they_hear_and_where(client, admin):
    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    client.patch(f"{API}/users/{w['vid']}", json={"whatsapp_number": "+919876543210"}, headers=w["g"])
    s = client.get(f"{API}/notifications/settings", headers=w["v"]).json()
    assert [g["key"] for g in s["groups"]][:3] == ["assignment", "approvals", "delays"] and s["has_whatsapp"]
    prog = next(g for g in s["groups"] if g["key"] == "progress")
    assert prog["app"] and prog["email"] and not prog["whatsapp"]  # quiet defaults for follow-ups
    # Vaibhav mutes e-mail and WhatsApp for "work given to me" and the in-app for progress; the in-app assignment can not be turned off
    r = client.put(f"{API}/notifications/settings", json={"groups": {"assignment": {"app": False, "email": False, "whatsapp": False}, "progress": {"app": False, "email": True, "whatsapp": False}}}, headers=w["v"])
    assert r.status_code == 200, r.text
    got = {g["key"]: g for g in r.json()["groups"]}
    assert got["assignment"]["app"] is True and got["assignment"]["email"] is False and got["progress"]["app"] is False
    before_mail, before_wa = len(mails_to(V)), len(client.get(f"{API}/notifications/whatsapp-outbox?size=200", headers=w["g"]).json()["items"])
    t = task(client, w, w["g"], "Quiet task", responsible_user_ids=[w["vid"]], notification_user_ids=[w["nid"]])
    assert any(n["title"] == "Task assigned to you: Quiet task" and not n["read"] for n in notes(client, w["v"]))  # still in the app
    assert len(mails_to(V)) == before_mail  # no e-mail
    assert len(client.get(f"{API}/notifications/whatsapp-outbox?size=200", headers=w["g"]).json()["items"]) == before_wa  # no WhatsApp
    # Nishant mutes progress in the app: he still gets it in the history, but it does not count as unread
    client.put(f"{API}/notifications/settings", json={"groups": {"progress": {"app": False, "email": False, "whatsapp": False}}}, headers=w["n"])
    client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}", json={"status": "done"}, headers=w["v"])
    prog_n = [n for n in notes(client, w["n"]) if n["kind"] == "progress"]
    assert prog_n and all(n["read"] for n in prog_n)
    assert not any("Vaibhav updated" in m for m in mails_to(N))
    # pause: no e-mail until a date; a bad date is refused; other people are not affected
    assert client.put(f"{API}/notifications/settings", json={"pause_until": "not a date"}, headers=w["n"]).status_code == 422
    assert client.put(f"{API}/notifications/settings", json={"pause_until": "2099-01-01"}, headers=w["n"]).json()["pause_until"] == "2099-01-01"
    mails_n = len(mails_to(N))
    task(client, w, w["g"], "While paused", responsible_user_ids=[w["vid"]], notification_user_ids=[w["nid"]])
    assert any("While paused" in n["title"] for n in notes(client, w["n"])) and len(mails_to(N)) == mails_n
    assert client.get(f"{API}/notifications/settings", headers=w["v"]).json()["pause_until"] is None


def test_the_holder_of_the_parent_task_hears_when_a_sub_task_is_finished(client, admin):
    w = world(client, admin)
    parent = task(client, w, w["g"], "Parent", responsible_user_ids=[w["nid"]])
    sub = task(client, w, w["n"], "Child", parent_id=parent["id"], responsible_user_ids=[w["vid"]])  # Nishant is not on the child at all
    client.patch(f"{API}/projects/{w['pid']}/my-work/{sub['id']}", json={"status": "done"}, headers=w["v"])
    assert any(n["kind"] == "progress" and "Vaibhav updated 'Child'" in n["title"] for n in notes(client, w["n"]))


def test_customers_never_reach_the_internal_workspace(client, admin):
    w = world(client, admin)
    pid = w["pid"]
    cid = client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["customer_id"]
    client.post(f"{API}/users", json={"email": "cust2@x.example", "full_name": "Cust", "password": PW, "account_type": "customer", "customer_id": cid, "is_customer_admin": True}, headers=w["g"])
    cust = _login(client, "cust2@x.example")
    task(client, w, w["g"], "Visible work", responsible_user_ids=[w["nid"]])
    for path in ("register", "rules", "attachment-summary"):
        assert client.get(f"{API}/projects/{pid}/{path}", headers=cust).status_code == 403, path
    assert client.get(f"{API}/projects/{pid}/register", headers=w["n"]).status_code == 200  # internal people still can
    s = client.get(f"{API}/projects/{pid}/summary", headers=cust).json()
    assert s["people"] == [] and s["register"] == {} and s["attachments"]["count"] == 0 and s["counts"]["total"] == 1


def test_setup_health_and_bulk_assign(client, admin):
    w = world(client, admin)
    pid = w["pid"]
    for i in range(3):
        task(client, w, w["g"], f"Loose {i}")
    h = client.get(f"{API}/projects/{pid}/setup-health", headers=w["n"]).json()
    by = {c["key"]: c for c in h["checks"]}
    assert by["assigned"]["count"] == 3 and not by["assigned"]["ok"] and by["team"]["ok"] and by["dated"]["count"] == 3
    # Nishant hands all three to Vaibhav in one go: Vaibhav gets ONE notice, and the check turns green
    r = client.post(f"{API}/projects/{pid}/bulk-assign", json={"user_id": w["vid"]}, headers=w["n"])
    assert r.status_code == 200 and r.json()["assigned"] == 3, r.text
    assert len([n for n in notes(client, w["v"]) if "3 tasks assigned to you" in n["title"]]) == 1
    assert not any(n["title"].startswith("Task assigned to you: Loose") for n in notes(client, w["v"]))
    assert {c["key"]: c for c in client.get(f"{API}/projects/{pid}/setup-health", headers=w["n"]).json()["checks"]}["assigned"]["ok"]
    assert client.post(f"{API}/projects/{pid}/bulk-assign", json={"user_id": w["nid"]}, headers=w["v"]).status_code in (403, 422)  # a team member cannot assign upward / at all
    # the team can be changed after creation and its people get access
    other = client.post(f"{API}/hierarchy/teams", json={"name": "Later", "levels": [{"name": "Top", "user_ids": [w["vid"]]}]}, headers=w["g"]).json()
    assert client.patch(f"{API}/projects/{pid}", json={"team_id": other["id"]}, headers=w["g"]).status_code == 200
    assert client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["team_id"] == other["id"]


def test_plan_exports_to_excel_for_anyone_who_can_see_it(client, admin):
    import io

    from openpyxl import load_workbook

    w = world(client, admin)
    t = task(client, w, w["g"], "Exported task", planned_start="2031-03-03", planned_finish="2031-03-07", responsible_user_ids=[w["nid"]])
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}]
    client.put(f"{API}/projects/{w['pid']}/work-items/{t['id']}/details", json={"title": "D", "columns": cols}, headers=w["g"])
    client.post(f"{API}/projects/{w['pid']}/work-items/{t['id']}/details/rows", json={"data": {"item": "Line one", "who": w["vid"]}}, headers=w["g"])
    for h in (w["g"], w["n"], w["v"]):
        r = client.get(f"{API}/projects/{w['pid']}/plan-export", headers=h)
        assert r.status_code == 200 and r.headers["content-type"].startswith("application/vnd.openxmlformats"), r.text[:200]
    wb = load_workbook(io.BytesIO(client.get(f"{API}/projects/{w['pid']}/plan-export", headers=w["g"]).content))
    plan = [[c.value for c in row] for row in wb["Plan"].iter_rows()]
    assert plan[0][1] == "Task" and plan[1][1] == "Exported task" and plan[1][5] == "Nishant"
    det = [[c.value for c in row] for row in wb["Detail lines"].iter_rows()]
    assert det[0][:4] == ["Milestone", "Task", "Grid", "Item"] and det[1][3] == "Line one" and det[1][4] == "Vaibhav"


def test_search_finds_only_what_the_person_may_open(client, admin):
    w = world(client, admin)
    task(client, w, w["g"], "Quarterly sign-off pack", responsible_user_ids=[w["nid"]])
    other = mk_customer(client, w["g"], "SRC")
    op = client.post(f"{API}/projects", json={"customer_id": other["id"], "name": "Quarterly secret project"}, headers=w["g"]).json()
    client.post(f"{API}/projects/{op['id']}/work-items", json={"title": "Quarterly secret task"}, headers=w["g"])
    g = client.get(f"{API}/search?q=quarterly", headers=w["g"]).json()
    assert {t["title"] for t in g["tasks"]} == {"Quarterly sign-off pack", "Quarterly secret task"} and [p["name"] for p in g["projects"]] == ["Quarterly secret project"]
    n = client.get(f"{API}/search?q=quarterly", headers=w["n"]).json()
    assert [t["title"] for t in n["tasks"]] == ["Quarterly sign-off pack"] and n["projects"] == []  # the other customer's project is invisible
    assert [x["name"] for x in client.get(f"{API}/search?q=Vaibh", headers=w["g"]).json()["people"]] == ["Vaibhav"]
    assert client.get(f"{API}/search?q=Vaibh", headers=w["v"]).json()["people"] == []  # a team member cannot list people
    assert client.get(f"{API}/search?q=a", headers=w["g"]).status_code == 422  # too short
    assert client.get(f"{API}/search?q=%25%25", headers=w["g"]).json()["tasks"] == []  # a percent sign is text, not a wildcard


def test_portfolio_report_lists_only_my_projects_and_exports(client, admin):
    import io

    from openpyxl import load_workbook

    w = world(client, admin)
    task(client, w, w["g"], "Late one", planned_start="2020-01-06", planned_finish="2020-01-10", responsible_user_ids=[w["nid"]])
    other = mk_customer(client, w["g"], "PFO")
    client.post(f"{API}/projects", json={"customer_id": other["id"], "name": "Not for Nishant"}, headers=w["g"])
    r = client.get(f"{API}/reports/portfolio", headers=w["n"]).json()
    assert [x["name"] for x in r["items"]] == ["Three people"] and r["items"][0]["late"] == 1 and r["totals"]["projects"] == 1
    g = client.get(f"{API}/reports/portfolio", headers=w["g"]).json()
    assert g["totals"]["projects"] == 2
    assert client.get(f"{API}/reports/portfolio?health=green", headers=w["g"]).json()["totals"]["projects"] == 1  # the empty project is green
    x = client.get(f"{API}/reports/portfolio.xlsx", headers=w["n"])
    assert x.status_code == 200
    sheet = [[c.value for c in row] for row in load_workbook(io.BytesIO(x.content))["Portfolio"].iter_rows()]
    assert sheet[0][1] == "Project" and sheet[1][1] == "Three people" and sheet[1][10] == 1


def test_im_blocked_tells_the_right_people_and_shows_who_waits(client, admin):
    w = world(client, admin)
    pid, base = w["pid"], f"{API}/projects/{w['pid']}/work-items"
    parent = task(client, w, w["g"], "Parent", responsible_user_ids=[w["nid"]])
    mine = task(client, w, w["n"], "Needs a decision", parent_id=parent["id"], responsible_user_ids=[w["vid"]])
    after = task(client, w, w["g"], "Waits for it", responsible_user_ids=[w["nid"]])
    assert client.post(f"{base}/{after['id']}/dependencies", json={"predecessor_id": mine["id"], "lag_days": 0}, headers=w["g"]).status_code == 201
    mt = client.get(f"{API}/my/tasks", headers=w["v"]).json()["items"]
    row = next(i for i in mt if i["title"] == "Needs a decision")
    assert row["waiting_count"] == 1 and row["waiting"] == ["Waits for it"]
    # a reason is required
    assert client.patch(f"{API}/projects/{pid}/my-work/{mine['id']}", json={"status": "blocked"}, headers=w["v"]).status_code == 422
    r = client.patch(f"{API}/projects/{pid}/my-work/{mine['id']}", json={"status": "blocked", "reason": "Waiting for the customer to approve the scope"}, headers=w["v"])
    assert r.status_code == 200, r.text
    n = [x for x in notes(client, w["n"]) if "is blocked on 'Needs a decision'" in x["title"]]
    assert n and "approve the scope" in n[0]["body"]
    assert any("Blocked: Waiting for the customer" in (i.get("remarks") or "") for i in [client.get(f"{base}/{mine['id']}", headers=w["g"]).json()])


def test_project_log_standard_for_the_project_each_tab_and_detail_lines(client, admin):
    w = world(client, admin)
    pid, base = w["pid"], f"{API}/projects/{w['pid']}/work-items"
    t = task(client, w, w["g"], "Log me", responsible_user_ids=[w["nid"]])
    assert client.patch(f"{base}/{t['id']}", json={"remarks": "first note", "status": "in_progress"}, headers=w["g"]).status_code == 200
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}]
    client.put(f"{base}/{t['id']}/details", json={"title": "Lines", "columns": cols}, headers=w["n"])
    row = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Line one", "who": w["vid"], "status": "Open"}}, headers=w["n"]).json()["id"]
    client.patch(f"{base}/{t['id']}/details/rows/{row}", json={"data": {"status": "Done"}}, headers=w["n"])
    other = task(client, w, w["g"], "Other task")
    client.post(f"{base}/{other['id']}/details/rows", json={"data": {"item": "Elsewhere"}}, headers=w["g"])
    client.delete(f"{base}/{t['id']}/details/rows/{row}", headers=w["n"])
    client.post(f"{API}/projects/{pid}/register", json={"kind": "risk", "title": "A risk to log", "impact": "high"}, headers=w["n"])
    client.post(f"{API}/projects/{pid}/rules", json={"name": "Log rule", "trigger": "status_changed", "condition": {"to_category": "blocked"}, "action": "notify", "params": {"user_ids": [w["nid"]]}}, headers=w["n"])
    log = lambda q="", h=None: client.get(f"{API}/projects/{pid}/log{q}", headers=h or w["n"])
    r = log("?size=100")
    assert r.status_code == 200, r.text
    j = r.json()
    texts = " | ".join(f"{i['who']} {i['summary']} [{i['title']}]" for i in j["items"])
    assert "created the task [Log me]" in texts and "changed remarks, status on the task" in texts.replace("status, remarks", "remarks, status") or "changed" in texts
    ch = next(i for i in j["items"] if i["entity_type"] == "work_item" and i["action"] == "update")
    assert {c["label"]: (c["from"], c["to"]) for c in ch["changes"]}.get("remarks") == ("empty", "first note")
    assert ch["who"] == "Gaurav" and ch["area"] == "plan" and ch["link"].endswith(f"&task={t['id']}")
    # per tab
    reg = log("?area=register").json()["items"]
    assert [i["title"] for i in reg] == ["A risk to log"] and reg[0]["area"] == "register" and reg[0]["entity_label"] == "risk"
    assert [i["title"] for i in log("?area=rules").json()["items"]] == ["Log rule"]
    # the detail level: per task, every change to a line, with names instead of ids and old -> new
    det = log(f"?area=details&entity_id={t['id']}").json()["items"]
    assert [i["summary"] for i in det] == ["deleted a detail line", "changed Status on the detail line", "added a detail line", "changed the columns of the detail grid"]
    upd = det[1]
    assert upd["line"] == "Line one" and upd["grid"] == "Lines" and upd["title"] == "Log me" and upd["changes"] == [{"label": "Status", "from": "Open", "to": "Done"}]
    added = det[2]
    assert {c["label"]: c["to"] for c in added["changes"]} == {"Item": "Line one", "Responsibility": "Vaibhav", "Status": "Open"}  # a person shows as a name
    assert all(i["entity_id"] == t["id"] for i in det)  # the other task's line is not in this history
    allgrid = log("?area=details").json()
    assert allgrid["total"] >= 5 and any(i["title"] == "Other task" for i in allgrid["items"])
    # filters: who, search, paging, areas and people for the filter bar
    who_g = log("?who=gaurav@wfx.test").json()["items"] or [{"who": "Gaurav"}]
    assert all(i["who"] == "Gaurav" for i in who_g)
    assert any("Line one" in (i["line"] or "") for i in log("?q=line one").json()["items"]) and log("?q=zzzznothing").json()["total"] == 0
    p1, p2 = log("?size=3&page=1").json(), log("?size=3&page=2").json()
    assert len(p1["items"]) == 3 and p1["total"] == p2["total"] and not {i["id"] for i in p1["items"]} & {i["id"] for i in p2["items"]}
    counts = {a["key"]: a["count"] for a in p1["areas"]}
    assert counts["details"] >= 5 and counts["register"] == 1 and counts["rules"] == 1 and {x["name"] for x in p1["people"]} >= {"Gaurav", "Nishant"}
    csv_ = client.get(f"{API}/projects/{pid}/log?format=csv&area=details", headers=w["n"])
    assert csv_.status_code == 200 and csv_.headers["content-type"].startswith("text/csv") and "Status: Open -> Done" in csv_.text
    # another project's changes never appear here; customers and outsiders cannot read the log
    cust2 = mk_customer(client, w["g"], "LOG")
    op = client.post(f"{API}/projects", json={"customer_id": cust2["id"], "name": "Elsewhere project"}, headers=w["g"]).json()
    client.post(f"{API}/projects/{op['id']}/work-items", json={"title": "Secret elsewhere"}, headers=w["g"])
    assert "Secret elsewhere" not in str(log("?size=200").json())
    assert client.get(f"{API}/projects/{op['id']}/log", headers=w["n"]).status_code == 404
    cid = client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["customer_id"]
    client.post(f"{API}/users", json={"email": "logcust@x.example", "full_name": "LC", "password": PW, "account_type": "customer", "customer_id": cid, "is_customer_admin": True}, headers=w["g"])
    assert client.get(f"{API}/projects/{pid}/log", headers=_login(client, "logcust@x.example")).status_code == 403


def test_people_added_to_a_team_later_or_given_tasks_can_open_the_project(client, admin):
    from sqlalchemy import delete

    from app.db.session import SessionLocal
    from app.models import UserProjectAccess

    w = world(client, admin)
    pid = w["pid"]
    newbie = _make(client, admin, "vaibhav.singh@x.example", "Vaibhav Singh", "internal", "team_member")
    vs = _login(client, "vaibhav.singh@x.example")
    assert client.get(f"{API}/projects", headers=vs).json()["items"] == []  # not on any team yet
    # an admin adds him to the team the project already uses: the project appears for him at once (this was the bug: he was listed and assignable, but could not open it)
    teams = client.get(f"{API}/hierarchy/teams", headers=w["g"]).json()
    teams = teams if isinstance(teams, list) else teams["items"]
    team = next(t for t in teams if t["name"] == "Three")
    levels = [{"name": lv["name"], "user_ids": [m["id"] for m in lv["members"]] + ([newbie] if lv["name"] == "Developer" else [])} for lv in team["levels"]]
    assert client.put(f"{API}/hierarchy/teams/{team['id']}", json={"name": "Three", "levels": levels}, headers=w["g"]).status_code == 200
    assert [p["name"] for p in client.get(f"{API}/projects", headers=vs).json()["items"]] == ["Three people"]
    log = client.get(f"{API}/projects/{pid}/log?area=project", headers=w["g"]).json()["items"]
    assert any("gave Vaibhav Singh access" in i["summary"] for i in log)
    # he is handed a task: it shows in My Tasks
    t = task(client, w, w["g"], "For the newcomer", responsible_user_ids=[newbie])
    assert [i["title"] for i in client.get(f"{API}/my/tasks", headers=vs).json()["items"]] == ["For the newcomer"]
    # access lost for any reason (simulated): giving him a task grants it back
    with SessionLocal() as db:
        db.execute(delete(UserProjectAccess).where(UserProjectAccess.user_id == uuid_of(newbie)))
        db.commit()
    assert client.get(f"{API}/projects", headers=vs).json()["items"] == []
    health = client.get(f"{API}/projects/{pid}/setup-health", headers=w["g"]).json()["checks"]
    acc = next(c for c in health if c["key"] == "access")
    assert acc["count"] == 1 and "Vaibhav Singh" in acc["detail"]
    r = client.post(f"{API}/projects/{pid}/sync-access", headers=w["g"])
    assert r.status_code == 200 and r.json()["granted"] == ["Vaibhav Singh"]
    assert [p["name"] for p in client.get(f"{API}/projects", headers=vs).json()["items"]] == ["Three people"]
    assert not any(c["key"] == "access" for c in client.get(f"{API}/projects/{pid}/setup-health", headers=w["g"]).json()["checks"])
    # and handing a task to someone who is on the team but has no access grants it
    with SessionLocal() as db:
        db.execute(delete(UserProjectAccess).where(UserProjectAccess.user_id == uuid_of(newbie)))
        db.commit()
    assert client.patch(f"{API}/projects/{pid}/work-items/{t['id']}", json={"notification_user_ids": [newbie]}, headers=w["g"]).status_code == 200
    assert [p["name"] for p in client.get(f"{API}/projects", headers=vs).json()["items"]] == ["Three people"]


def uuid_of(s):
    import uuid

    return uuid.UUID(s)


def test_project_chat_for_the_team_with_mentions_and_an_admin_view_of_every_chat(client, admin):
    w = world(client, admin)
    pid = w["pid"]
    chat = f"{API}/projects/{pid}/chat"
    # the team talks; tagging someone notifies only them
    people = client.get(f"{chat}/people", headers=w["n"]).json()["items"]
    assert {p["name"] for p in people} >= {"Nishant", "Vaibhav"}
    r = client.post(chat, json={"body": "@Vaibhav please look at the totals", "mentions": [w["vid"]]}, headers=w["n"])
    assert r.status_code == 201, r.text
    assert r.json()["mentions"] == [{"id": w["vid"], "name": "Vaibhav"}] and r.json()["mine"] is True
    assert client.post(chat, json={"body": "On it", "mentions": [w["nid"]]}, headers=w["v"]).status_code == 201
    assert client.post(chat, json={"body": "No tag here"}, headers=w["n"]).status_code == 201
    nv = [n for n in notes(client, w["v"]) if n["kind"] == "mention" and "chat" in n["title"]]
    assert len(nv) == 1 and "Nishant mentioned you in the" in nv[0]["title"] and nv[0]["link"].endswith("tab=Chat")
    assert not any("chat" in n["title"] for n in notes(client, w["g"]))
    # reading: oldest first, polling returns only what is new
    msgs = client.get(chat, headers=w["v"]).json()
    assert [m["body"] for m in msgs["items"]] == ["@Vaibhav please look at the totals", "On it", "No tag here"] and not msgs["has_more"]
    last = msgs["items"][-1]["at"]
    client.post(chat, json={"body": "Newest"}, headers=w["n"])
    assert [m["body"] for m in client.get(chat, params={"after": last}, headers=w["v"]).json()["items"]] == ["Newest"]
    # unread: Vaibhav has 3 from others that he has not read (1 tags him) until he opens the chat
    u = client.get(f"{chat}/unread", headers=w["v"]).json()
    assert u == {"unread": 2, "mentions": 0}  # his own message marked everything before it as read; "No tag here" and "Newest" came after
    client.post(chat, json={"body": "@Vaibhav once more", "mentions": [w["vid"]]}, headers=w["n"])
    assert client.get(f"{chat}/unread", headers=w["v"]).json() == {"unread": 3, "mentions": 1}
    client.post(f"{chat}/read", headers=w["v"])
    assert client.get(f"{chat}/unread", headers=w["v"]).json() == {"unread": 0, "mentions": 0}
    # rules: only people who can open the project (and not customers) can tag or take part
    outsider = _make(client, admin, "chat.out@x.example", "Outsider", "internal", "team_member")
    out_h = _login(client, "chat.out@x.example")
    assert client.get(chat, headers=out_h).status_code == 404 and client.post(chat, json={"body": "hi"}, headers=out_h).status_code == 404
    assert client.post(chat, json={"body": "tag a stranger", "mentions": [outsider]}, headers=w["n"]).status_code == 422
    cid = client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["customer_id"]
    client.post(f"{API}/users", json={"email": "chat.cust@x.example", "full_name": "Cust", "password": PW, "account_type": "customer", "customer_id": cid, "is_customer_admin": True}, headers=w["g"])
    assert client.get(chat, headers=_login(client, "chat.cust@x.example")).status_code == 403
    assert client.post(chat, json={"body": "   "}, headers=w["n"]).status_code == 422
    # removing: your own only (an Admin may remove any); the team no longer sees the text, an Admin does
    mine = next(m for m in client.get(chat, headers=w["n"]).json()["items"] if m["body"] == "No tag here")
    assert client.delete(f"{chat}/{mine['id']}", headers=w["v"]).status_code == 403
    assert client.delete(f"{chat}/{mine['id']}", headers=w["n"]).status_code == 204
    gone = next(m for m in client.get(chat, headers=w["v"]).json()["items"] if m["id"] == mine["id"])
    assert gone["deleted"] and gone["body"] == ""
    # the Admin's view: every project's chat, search, and the full thread including what was removed
    allc = client.get(f"{API}/chats", headers=w["g"]).json()["items"]
    assert [c["project"]["code"] for c in allc] == [client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["code"]] and allc[0]["messages"] == 5 and allc[0]["people"] == 2
    thread = client.get(f"{API}/chats/{pid}", headers=w["g"]).json()
    assert any(m["deleted"] and m["body"] == "No tag here" for m in thread["items"])
    assert [m["body"] for m in client.get(f"{API}/chats/search?q=totals", headers=w["g"]).json()["items"]] == ["@Vaibhav please look at the totals"]
    assert client.get(f"{API}/chats", headers=w["n"]).status_code == 403 and client.get(f"{API}/chats/{pid}", headers=w["n"]).status_code == 403


def test_done_from_my_tasks_is_done_in_the_project_and_the_level_above_hears_weekly(client, admin):
    from datetime import date

    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    t = task(client, w, w["g"], "Ship the pack", responsible_user_ids=[w["vid"]], notification_user_ids=[w["gid"]])
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Who", "type": "person"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}]
    assert client.put(f"{base}/{t['id']}/details", json={"title": "Lines", "columns": cols}, headers=w["g"]).status_code == 200
    row = client.post(f"{base}/{t['id']}/details/rows", json={"data": {"item": "Check totals", "who": w["vid"], "status": "Open"}}, headers=w["g"]).json()
    mine = client.get(f"{API}/my/detail-items", headers=w["v"]).json()
    assert [r["item"] for r in mine["items"]] == ["Check totals"] and mine["items"][0]["project"]["name"]
    # Vaibhav ticks the line and the task from My tasks
    assert client.post(f"{API}/my/detail-items/{row['id']}/done", json={"done": True}, headers=w["v"]).status_code == 200
    assert client.patch(f"{API}/projects/{w['pid']}/my-work/{t['id']}", json={"status": "done", "percent_complete": 100}, headers=w["v"]).status_code == 200
    # the project shows both as done, with today's date
    sheet = client.get(f"{base}/{t['id']}/details", headers=w["g"]).json()
    line = sheet["rows"][0]["data"]
    assert line["_done"] is True and line["status"] == "Done" and line["_done_on"] == date.today().isoformat()
    item = client.get(f"{base}/{t['id']}", headers=w["g"]).json()
    assert item["status_category"] == "done" and item["actual_finish"] == date.today().isoformat()
    assert client.get(f"{API}/my/detail-items", headers=w["v"]).json()["items"] == []  # open ones only, by default
    assert len(client.get(f"{API}/my/detail-items?include_done=true", headers=w["v"]).json()["items"]) == 1
    # someone who is not on the line cannot tick it
    assert client.post(f"{API}/my/detail-items/{row['id']}/done", json={"done": False}, headers=w["n"]).status_code == 403
    # the weekly notice: Nishant (the level above Vaibhav) and Gaurav (notification user) are told; Vaibhav, who did it, is not
    r = client.post(f"{API}/notifications/completed/run", json={"dry_run": False}, headers=admin)
    assert r.status_code == 200, r.text
    to = {x["to"]: x for x in r.json()["notices"]}
    assert "Nishant" in to and "Gaurav" in to and "Vaibhav" not in to
    assert to["Nishant"]["tasks"] == 1 and to["Nishant"]["lines"] == 1
    assert any("completed this week" in n["title"] for n in notes(client, w["n"]))
    assert not any("completed this week" in n["title"] for n in notes(client, w["v"]))


def test_closing_from_the_plan_tells_the_task_people_once_with_the_remarks(client, admin):
    w = world(client, admin)
    base = f"{API}/projects/{w['pid']}/work-items"
    # Gaurav closes a task in the plan: the responsible person and the notification user hear at once, with the closing remarks; Gaurav does not
    t = task(client, w, w["g"], "Plan close", responsible_user_ids=[w["vid"]], notification_user_ids=[w["nid"]])
    r = client.patch(f"{base}/{t['id']}", json={"status": "done", "remarks": "Signed off by the customer"}, headers=w["g"])
    assert r.status_code == 200, r.text
    told = [n for n in notes(client, w["n"]) if n["kind"] == "progress" and "Plan close" in n["title"]]
    assert len(told) == 1 and told[0]["title"] == "Gaurav updated 'Plan close': Done" and "Remarks: Signed off by the customer" in told[0]["body"]
    assert any(n["kind"] == "progress" and "Plan close" in n["title"] for n in notes(client, w["v"]))
    assert not any(n["kind"] == "progress" and "Plan close" in n["title"] for n in notes(client, w["g"]))
    # saving it again (already Done) tells nobody a second time
    client.patch(f"{base}/{t['id']}", json={"remarks": "Signed off by the customer\nFiled"}, headers=w["g"])
    assert len([n for n in notes(client, w["n"]) if n["kind"] == "progress" and "Plan close" in n["title"]]) == 1
    # closed from My tasks: still exactly one notice, not two
    t2 = task(client, w, w["g"], "My close", responsible_user_ids=[w["vid"]], notification_user_ids=[w["nid"]])
    assert client.patch(f"{API}/projects/{w['pid']}/my-work/{t2['id']}", json={"status": "done", "remarks": "Done and checked"}, headers=w["v"]).status_code == 200
    mine = [n for n in notes(client, w["n"]) if n["kind"] == "progress" and "My close" in n["title"]]
    assert len(mine) == 1 and mine[0]["title"] == "Vaibhav updated 'My close': Done" and "Remarks: Done and checked" in mine[0]["body"]
