"""Choosable waits: how late a task is before the project manager and top management are told (per project), and the same on each rule."""
from datetime import date, timedelta

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_project_waits_for_late_notices(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "nw1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    assert client.patch(base, json={"status": "ACTIVE"}, headers=admin).status_code == 200
    assert client.get(f"{base}/delay-notices", headers=admin).json() == {"pm_after": "3", "top_after": "5"}  # the old fixed values are the default
    assert client.put(f"{base}/delay-notices", json={"pm_after": "0", "top_after": "5"}, headers=admin).status_code == 422
    assert client.put(f"{base}/delay-notices", json={"pm_after": "1w", "top_after": "off"}, headers=admin).json() == {"pm_after": "1w", "top_after": "off"}
    _task(client, admin, p, "Late one", planned_start="2020-01-06", planned_finish="2020-01-10", responsible_user_ids=[c])
    run = lambda day: client.post(f"{API}/notifications/delay-notices/run", json={"as_of": day, "dry_run": False}, headers=admin).json()  # noqa: E731
    assert [s for s in run("2020-01-15")["sent"] if s["project"] == p["code"]] == []  # 3 working days late, but the wait is a week
    sent = [s for s in run("2020-01-17")["sent"] if s["project"] == p["code"]]
    assert sent and {s["after"] for s in sent} == {"1 week"}  # owner and PM only: top management is set to never
    assert [s for s in run("2020-02-20")["sent"] if s["project"] == p["code"]] == []
    assert any(n["kind"] == "delay3" for n in client.get(f"{API}/notifications", headers=_login(client, "c.nw1@x.example")).json()["items"])


def test_rule_tells_pm_and_top_management_after_its_waits(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "nw2", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    later = date.today() + timedelta(days=30)
    t = _task(client, admin, p, "Build it", planned_start=later.isoformat(), planned_finish=(later + timedelta(days=5)).isoformat(), responsible_user_ids=[c])
    body = {"name": "Blocked", "trigger": "status_changed", "condition": {"to_category": "blocked"}, "action": "notify", "params": {"user_ids": [d], "pm_after": "2", "top_after": "0"}}
    assert client.post(f"{base}/rules", json={**body, "params": {**body["params"], "top_after": "9d"}}, headers=admin).status_code == 422
    r = client.post(f"{base}/rules", json=body, headers=admin)
    assert r.status_code == 201 and r.json()["params"]["pm_after"] == "2" and r.json()["params"]["top_after"] == "0", r.text

    client.patch(f"{base}/work-items/{t['id']}", json={"status": "blocked"}, headers=admin)
    top = [n for n in client.get(f"{API}/notifications", headers=_login(client, "a.nw2@x.example")).json()["items"] if n["kind"] == "rule"]
    assert len(top) == 1 and "top management" in top[0]["body"]  # straight away
    run = lambda day: client.post(f"{API}/notifications/delay-notices/run", json={"as_of": day.isoformat(), "dry_run": False}, headers=admin).json()["rule_followups"]  # noqa: E731
    assert run(date.today()) == []  # the project manager's wait of 2 days has not passed
    assert [x["to"] for x in run(date.today() + timedelta(days=5))] == ["pm"]
    assert run(date.today() + timedelta(days=9)) == []  # once only

    # unblocked before the wait is over: nobody is chased
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "in_progress"}, headers=admin)
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "blocked"}, headers=admin)
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "in_progress"}, headers=admin)
    assert run(date.today() + timedelta(days=5)) == []
