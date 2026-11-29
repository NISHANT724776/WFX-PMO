"""Phase 9 (step 4): delay escalation up the hierarchy, notifications, the e-mail outbox and the Monday digest."""
from tests.conftest import settle
from tests.test_access import API, mk_customer

PW = "Some-Long-Password-1"


def _user(client, admin, email, role="developer"):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", "role_code": role}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _login(client, email):
    settle(email)
    return {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()["access_token"]}


def _setup(client, admin, code, status="ACTIVE", grace=1, party=None):
    """Team of four levels (Management a, PM b, APM c, Developers d). A task due Tue 1 Dec 2026, held by the developer."""
    a, b = _user(client, admin, f"a.{code}@x.example", "project_manager"), _user(client, admin, f"b.{code}@x.example", "project_manager")
    c, d = _user(client, admin, f"c.{code}@x.example", "assistant_pm"), _user(client, admin, f"d.{code}@x.example")
    team = client.post(f"{API}/hierarchy/teams", json={"name": f"T {code}", "levels": [{"name": "Management", "user_ids": [a]}, {"name": "PM", "user_ids": [b]}, {"name": "APM", "user_ids": [c]}, {"name": "Developers", "user_ids": [d]}]}, headers=admin).json()
    cust = mk_customer(client, admin, code.upper())
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Esc", "team_id": team["id"], "status": status, "grace_days": grace}, headers=admin)
    assert p.status_code == 201, p.text
    p = p.json()
    body = {"title": "Build report", "planned_start": "2026-11-30", "planned_finish": "2026-12-01"}
    if party:
        body["responsible_party"] = party
    t = client.post(f"{API}/projects/{p['id']}/work-items", json=body, headers=admin).json()
    assert client.put(f"{API}/projects/{p['id']}/work-items/{t['id']}/assignees", json={"owner_user_id": d}, headers=admin).status_code == 200
    return p, t, (a, b, c, d), cust


def _run(client, admin, day, dry=False, project=None):
    r = client.post(f"{API}/notifications/escalation/run", json={"dry_run": dry, "as_of": day, **({"project_id": project} if project else {})}, headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


def _owner(client, admin, p, t):
    view = client.get(f"{API}/projects/{p['id']}/work-items/{t['id']}/assignees", headers=admin).json()["assignees"]
    return {x["role"]: [y["user_id"] for y in view if y["role"] == x["role"]] for x in view}


def test_nothing_happens_inside_the_grace_period(client, admin):
    p, t, (a, b, c, d), _ = _setup(client, admin, "e1")
    r = _run(client, admin, "2026-12-02")  # due Tue 1 Dec, grace 1 working day: still fine on Wed 2 Dec
    assert r["moved"] == [] and _owner(client, admin, p, t)["owner"] == [d]


def test_a_delayed_task_moves_one_level_up_then_again_after_two_working_days(client, admin):
    p, t, (a, b, c, d), _ = _setup(client, admin, "e2")
    dry = _run(client, admin, "2026-12-03", dry=True)
    assert [m["level"] for m in dry["moved"]] == ["APM"] and _owner(client, admin, p, t)["owner"] == [d]  # a dry run changes nothing
    r = _run(client, admin, "2026-12-03")  # Thu 3 Dec: past the grace
    assert [(m["from"], m["level"], m["step"]) for m in r["moved"]] == [("d.e2", "APM", 1)]
    o = _owner(client, admin, p, t)
    assert o["owner"] == [c] and o["helper"] == [d]  # APM owns it, the developer stays as a helper
    assert client.get(f"{API}/projects/{p['id']}/work-items/{t['id']}", headers=admin).json()["owner_name"] == "c.e2"
    assert _run(client, admin, "2026-12-03")["moved"] == []  # the same day again: nothing
    assert _run(client, admin, "2026-12-04")["moved"] == []  # one working day later: still waiting
    r2 = _run(client, admin, "2026-12-07")  # Mon: two working days since the move (Fri, Mon)
    assert [(m["level"], m["step"]) for m in r2["moved"]] == [("PM", 2)] and _owner(client, admin, p, t)["owner"] == [b]
    r3 = _run(client, admin, "2026-12-09")
    assert [(m["level"], m["step"]) for m in r3["moved"]] == [("Management", 3)] and _owner(client, admin, p, t)["owner"] == [a]
    r4 = _run(client, admin, "2026-12-11")  # the top: nowhere higher to go
    assert r4["moved"] == [] and [x["task"] for x in r4["at_top"]] == ["Build report"]
    esc = client.get(f"{API}/projects/{p['id']}/escalations", headers=admin).json()["items"]
    assert esc[0]["step"] == 3 and [m["level"] for m in esc[0]["moves"]] == ["APM", "PM", "Management"]


def test_the_person_above_is_told_in_the_app_and_by_email(client, admin):
    p, t, (a, b, c, d), _ = _setup(client, admin, "e3")
    _run(client, admin, "2026-12-03")
    mine = client.get(f"{API}/notifications", headers=_login(client, "c.e3@x.example")).json()
    assert mine["unread"] == 1 and mine["items"][0]["kind"] == "escalation" and "Build report" in mine["items"][0]["title"] and f"task={t['id']}" in mine["items"][0]["link"]
    told_dev = client.get(f"{API}/notifications", headers=_login(client, "d.e3@x.example")).json()
    assert told_dev["unread"] == 1  # the previous holder hears about it too
    outbox = client.get(f"{API}/notifications/outbox", headers=admin).json()
    assert {x["to"] for x in outbox["items"]} >= {"c.e3@x.example", "d.e3@x.example"} and outbox["counts"].get("not_configured", 0) >= 2  # no SMTP here: kept, not lost
    h = _login(client, "c.e3@x.example")
    nid = mine["items"][0]["id"]
    assert client.post(f"{API}/notifications/{nid}/read", headers=h).json()["read"] is True
    assert client.get(f"{API}/notifications/unread-count", headers=h).json()["unread"] == 0
    assert client.post(f"{API}/notifications/{nid}/read", headers=_login(client, "b.e3@x.example")).status_code == 404  # not someone else's
    assert client.post(f"{API}/notifications/read-all", headers=_login(client, "d.e3@x.example")).json()["marked"] == 1


def test_finishing_the_task_clears_the_escalation(client, admin):
    p, t, (a, b, c, d), _ = _setup(client, admin, "e4")
    _run(client, admin, "2026-12-03")
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"status": "done", "actual_finish": "2026-12-03"}, headers=admin).status_code == 200
    r = _run(client, admin, "2026-12-07")
    assert r["moved"] == [] and r["reset"] == 1
    assert client.get(f"{API}/projects/{p['id']}/escalations", headers=admin).json()["items"] == []


def test_only_active_projects_with_a_team_escalate(client, admin):
    p, t, *_ = _setup(client, admin, "e5", status="DRAFT")
    r = _run(client, admin, "2026-12-03", project=p["id"])
    assert r["moved"] == [] and "Active" in r["skipped_projects"][0]["reason"]
    cust = mk_customer(client, admin, "E5B")
    q = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "No team", "status": "ACTIVE"}, headers=admin).json()
    r2 = _run(client, admin, "2026-12-03", project=q["id"])
    assert "no hierarchy team" in r2["skipped_projects"][0]["reason"]


def test_a_customer_held_task_also_e_mails_the_customers_addresses(client, admin):
    p, t, users, cust = _setup(client, admin, "e6", party="Customer")
    r = client.patch(f"{API}/customers/{cust['id']}", json={"version": cust["version"], "notification_emails": ["finance@e6.example", "it@e6.example"]}, headers=admin)
    assert r.status_code == 200, r.text
    _run(client, admin, "2026-12-03")
    to = {x["to"] for x in client.get(f"{API}/notifications/outbox", headers=admin).json()["items"]}
    assert {cust["contact_email"], "finance@e6.example", "it@e6.example"} <= to


def test_monday_digest_goes_to_the_top_level(client, admin):
    p, t, (a, b, c, d), _ = _setup(client, admin, "e7")
    dry = client.post(f"{API}/notifications/digest/run", json={"dry_run": True, "as_of": "2026-12-07"}, headers=admin).json()
    assert [x["to"] for x in dry["digests"]] == ["a.e7"] and dry["digests"][0]["delayed"] == 1
    assert client.get(f"{API}/notifications", headers=_login(client, "a.e7@x.example")).json()["unread"] == 0  # a dry run sends nothing
    client.post(f"{API}/notifications/digest/run", json={"dry_run": False, "as_of": "2026-12-07"}, headers=admin)
    mine = client.get(f"{API}/notifications", headers=_login(client, "a.e7@x.example")).json()
    assert mine["items"][0]["kind"] == "digest" and "Build report" in mine["items"][0]["body"]
    # nothing delayed, no digest
    assert client.post(f"{API}/notifications/digest/run", json={"dry_run": True, "as_of": "2026-11-20"}, headers=admin).json()["digests"] == []


def test_only_an_admin_runs_the_escalation(client, admin):
    p, t, users, _ = _setup(client, admin, "e8")
    h = _login(client, "b.e8@x.example")
    assert client.post(f"{API}/notifications/escalation/run", json={}, headers=h).status_code == 403
    assert client.get(f"{API}/notifications/outbox", headers=h).status_code == 403


def test_the_scheduler_runs_once_a_day_at_the_set_hour(client, admin):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from app.core import scheduler

    ist = ZoneInfo("Asia/Kolkata")
    assert scheduler.tick(datetime(2026, 12, 3, 17, 59, tzinfo=ist)) == {}  # before 18:00
    first = scheduler.tick(datetime(2026, 12, 3, 18, 0, tzinfo=ist))
    assert "escalation" in first and "digest" not in first  # Thursday: no digest
    assert scheduler.tick(datetime(2026, 12, 3, 18, 30, tzinfo=ist)) == {}  # already ran today
    mon = scheduler.tick(datetime(2026, 12, 7, 9, 0, tzinfo=ist))
    assert "digest" in mon and "escalation" not in mon  # Monday 09:00: the digest (the 18:00 run is later)
